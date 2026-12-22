import {
  Episodes,
  coversNow,
  insertScan,
  lastOn,
} from './history.js';
import {
  packageKey,
  splitPackageKey,
  versionKey,
} from './versions.js';
import {
  compareStrings,
  hasOwn,
  isNonEmptyString,
  isPlainObject,
  isValidEcosystem,
  toBoundedInt,
  validateAcceptanceBody,
  validateAdvisoryBody,
  validateAmendmentBody,
  validateChangeBody,
  validateExploitedBody,
  validateFreezeBody,
  validatePlanBody,
  validateReleaseBody,
  validateScanBody,
  validateTokenBody,
  validateWithdrawalBody,
  validateYankBody,
} from './validate.js';

const LATEST_SCAN = 14n;            // days a scan may be behind the highest accepted day
const KEPT_VIEWS = 32;              // earlier states of knowledge kept for one deployment
const SAFE_PLAN_DAY_MAX = 9_000_000_000_000_000n;
const BIG_BASE = 7_000_000; // exact multiple of 7
const BIG_PAST = 700_000;   // exact multiple of 7
const BIG_FUTURE = 5_600_000; // exact multiple of 7
const BIG_WINDOW = 5_000_000n;
const BIG_WINDOW_NUM = 5_000_000;

export function slaDays(severity) {
  if (severity >= 90) return 7n;
  if (severity >= 70) return 30n;
  if (severity >= 40) return 90n;
  return 180n;
}

export function exposureWeight(criticality, severity, exploited, overdue) {
  return criticality * severity * (exploited ? 10 : 1) * (overdue ? 5 : 1);
}

function mapBigDay(x, refDay, baseDay) {
  const diff = x - refDay;
  if (diff >= -BIG_WINDOW && diff <= BIG_WINDOW) {
    return baseDay + Number(diff);
  }
  const wd = Number(((x % 7n) + 7n) % 7n);
  if (diff < -BIG_WINDOW) {
    return BIG_PAST + wd;
  }
  return baseDay + BIG_FUTURE + wd;
}

/**
 * Monotonically project an arbitrary BigInt day relative to refDay into safe Number space.
 * Preserves exact offsets within [-BIG_WINDOW, +BIG_WINDOW] and exact containment for any
 * freeze interval [from, until] evaluated at days near refDay, regardless of magnitude.
 */
function clampDayAround(x, refDay, baseDay) {
  const diff = x - refDay;
  if (diff >= -BIG_WINDOW && diff <= BIG_WINDOW) {
    return baseDay + Number(diff);
  }
  return diff < 0n ? baseDay - BIG_WINDOW_NUM - 1 : baseDay + BIG_WINDOW_NUM + 1;
}

function formatPackagesMap(pkgMap) {
  const pkgKeys = Array.from(pkgMap.keys()).sort(compareStrings);
  return pkgKeys.map((pk) => {
    const { ecosystem, package: pkg } = splitPackageKey(pk);
    return {
      ecosystem,
      package: pkg,
      version: pkgMap.get(pk),
    };
  });
}

export class State {
  constructor() {
    this.highestDay = 0n;
    this.asOfFloor = 0n;
    this.knownFloor = 0n;             // days before it accept no late scan and no `known`
    this.seq = 0;
    this.teams = new Map();
    this.deployments = new Map();
    this.sortedDeploymentIds = [];
    this.activeTokens = new Map();
    this.callerToken = new Map();
    this.seenTokens = new Set();
    this.releases = new Map();        // Map(packageKey -> [releasedVersionText, ...])
    this.releaseVersions = new Map(); // Map(packageKey -> Map(versionKey -> releasedVersionText))
    this.requires = new Map();        // Map(packageKey -> Map(releasedVersionText -> [{ package: targetPk, range }]))
    this.yanked = new Map();          // Map(packageKey -> [releasedVersionText, ...])
    this.yankedKeys = new Map();      // Map(packageKey -> Set(versionKey))
    this.freezes = new Map();         // Map(deployment_id -> [{ from: BigInt, until: BigInt }, ...])
    this.advisories = new Map();
    this.advisoriesByPackage = new Map(); // Map(packageKey -> [adv, ...])
    this.acceptances = new Map();     // Map(depId -> Map(advId -> [{ from, until }]))
    this.plans = new Map();
    this.idempotency = new Map();
  }

  static fromReset(reset) {
    const s = new State();
    if (reset === null) return s;

    s._registerToken('feed', 'feed', null, reset.feed_token);
    s._registerToken('scanner', 'scanner', null, reset.scanner_token);
    s._registerToken('ops', 'ops', null, reset.ops_token);

    for (const t of reset.teams) {
      s.teams.set(t.team_id, { team_id: t.team_id });
      s._registerToken(`team:${t.team_id}`, 'team', t.team_id, t.token);
    }

    const depIds = [];
    for (const d of reset.deployments) {
      const windows = [...d.windows];
      s.deployments.set(d.deployment_id, {
        deployment_id: d.deployment_id,
        team_id: d.team_id,
        // as of now
        criticality: d.criticality,
        windows,
        packages: new Map(), // Map(packageKey -> versionText as scanned)
        // by moment
        settings: [{ day: -1n, criticality: d.criticality, windows }],
        scans: [],           // [{ day, seq, heard, packages, via }], heard: the highest day once accepted
        episodes: new Episodes(),
        views: new Map(),    // Map(known -> Episodes) where a later scan changed the past
      });
      depIds.push(d.deployment_id);
    }
    depIds.sort(compareStrings);
    s.sortedDeploymentIds = depIds;
    return s;
  }

  _registerToken(callerId, role, teamId, token) {
    const oldToken = this.callerToken.get(callerId);
    if (oldToken !== undefined) {
      this.activeTokens.delete(oldToken);
    }
    this.callerToken.set(callerId, token);
    this.activeTokens.set(token, { callerId, role, teamId });
    this.seenTokens.add(token);
  }

  authenticate(token) {
    return this.activeTokens.get(token) || null;
  }

  lookupIdempotency(callerId, key) {
    const m = this.idempotency.get(callerId);
    if (!m) return null;
    return m.get(key) || null;
  }

  recordIdempotency(callerId, key, path, bodyHash, status, response) {
    let m = this.idempotency.get(callerId);
    if (!m) {
      m = new Map();
      this.idempotency.set(callerId, m);
    }
    m.set(key, { path, bodyHash, status, response });
  }

  getReleasedVersion(ecosystem, pkg, version) {
    const pk = packageKey(ecosystem, pkg);
    const verMap = this.releaseVersions.get(pk);
    if (!verMap) return null;
    const vk = versionKey(ecosystem, version);
    const released = verMap.get(vk);
    return released !== undefined ? released : null;
  }

  isYanked(ecosystem, pkg, version) {
    const pk = packageKey(ecosystem, pkg);
    const set = this.yankedKeys.get(pk);
    if (!set) return false;
    return set.has(versionKey(ecosystem, version));
  }

  /** Whether a scan of `day` comes too late. One of the current day or later never does. */
  isStaleScan(day) {
    return day < this.highestDay && (day < this.highestDay - LATEST_SCAN || day < this.knownFloor);
  }

  _deploymentsRunning(pk) {
    return [...this.deployments.values()].filter((dep) => dep.packages.has(pk));
  }

  /** The advisory changed on `day`: open and close what follows from that. */
  _updateAdvisory(adv, day) {
    const pk = packageKey(adv.ecosystem, adv.package);
    for (const dep of this._deploymentsRunning(pk)) {
      dep.episodes.set(adv, coversNow(adv, dep.packages.get(pk)), day);
    }
  }

  _addScan(dep, scan) {
    insertScan(dep.scans, scan);
    const before = dep.packages;
    dep.packages = dep.scans.at(-1).packages;
    if (scan.heard > scan.day) {
      dep.episodes = Episodes.of(dep.scans, this.advisoriesByPackage);
      return;
    }
    for (const pk of new Set([...before.keys(), ...dep.packages.keys()])) {
      const version = dep.packages.get(pk);
      if (version === before.get(pk)) continue;
      for (const adv of this.advisoriesByPackage.get(pk) ?? []) {
        dep.episodes.set(adv, coversNow(adv, version), scan.day);
      }
    }
  }

  /** Scans and episodes of a deployment as the service knew them at the end of day `known`; null
   *  is now. Of what can change a day up to `known`, only scans may be accepted after it. */
  _knownOf(dep, known) {
    if (known === null || dep.scans.every((scan) => scan.heard <= known)) return dep;
    let view = dep.views.get(known);
    if (!view) {
      const scans = dep.scans.filter((scan) => scan.heard <= known);
      view = { scans, episodes: Episodes.of(scans, this.advisoriesByPackage) };
      if (dep.views.size >= KEPT_VIEWS) dep.views.clear();
      if (known < this.highestDay) dep.views.set(known, view);   // no later request changes it
    }
    return view;
  }

  _acceptedUntil(depId, advId, day) {
    let highest = null;
    for (const { from, until } of this.acceptances.get(depId)?.get(advId) ?? []) {
      if (from <= day && day <= until && (highest === null || until > highest)) highest = until;
    }
    return highest;
  }

  isExposed(depId, advId) {
    return this.deployments.get(depId).episodes.open.has(advId);
  }

  /** The exposures of a deployment at the end of `asOf` (null: now) as known at the end of `known`
   *  (null: now), in no particular order, with the scan they come from. */
  _exposuresOf(dep, asOf, known) {
    const day = asOf ?? this.highestDay;
    const { scans, episodes } = this._knownOf(dep, known);
    const held = asOf === null ? [...episodes.open.values()] : episodes.on(day);
    return {
      scan: lastOn(scans, day),
      rows: held.map(({ advisory, opened_day: openedDay }) => {
        const { severity } = lastOn(advisory.revisions, day);
        const fixBy = openedDay + slaDays(severity);
        const acceptedUntil = this._acceptedUntil(dep.deployment_id, advisory.advisory_id, day);
        return {
          advisory,
          severity,
          openedDay,
          fixBy,
          exploited: advisory.exploited_day !== null && advisory.exploited_day <= day
            && (known === null || advisory.flag_day <= known),
          acceptedUntil,
          overdue: day > fixBy && acceptedUntil === null,
        };
      }),
    };
  }

  _computeVia(packagesMap) {
    const viaByPkg = new Map();
    if (packagesMap.size === 0) return viaByPkg;

    const adj = new Map();
    const inDegree = new Map();
    for (const pk of packagesMap.keys()) {
      adj.set(pk, []);
      inDegree.set(pk, 0);
      viaByPkg.set(pk, []);
    }

    for (const [pk, scannedVer] of packagesMap.entries()) {
      const { ecosystem, package: pkgName } = splitPackageKey(pk);
      const releasedText = this.getReleasedVersion(ecosystem, pkgName, scannedVer);
      if (releasedText === null) continue;
      const byVer = this.requires.get(pk);
      const reqs = byVer ? byVer.get(releasedText) : undefined;
      if (!reqs) continue;
      const edges = adj.get(pk);
      for (const req of reqs) {
        const targetPk = req.package;
        if (packagesMap.has(targetPk)) {
          edges.push(targetPk);
          inDegree.set(targetPk, inDegree.get(targetPk) + 1);
        }
      }
    }

    const topLevels = [];
    for (const [pk, deg] of inDegree.entries()) {
      if (deg === 0) {
        topLevels.push({ pk, name: splitPackageKey(pk).package });
      }
    }
    topLevels.sort((a, b) => compareStrings(a.name, b.name));

    for (const { pk: rootPk, name: rootName } of topLevels) {
      const visited = new Set([rootPk]);
      const stack = [rootPk];
      while (stack.length > 0) {
        const cur = stack.pop();
        viaByPkg.get(cur).push(rootName);
        const nexts = adj.get(cur);
        for (let i = 0; i < nexts.length; i++) {
          const nxt = nexts[i];
          if (!visited.has(nxt)) {
            visited.add(nxt);
            stack.push(nxt);
          }
        }
      }
    }

    return viaByPkg;
  }

  formatDeployment(d, asOf = null) {
    const day = asOf ?? this.highestDay;
    const scan = lastOn(d.scans, day);
    const { criticality, windows } = lastOn(d.settings, day);
    return {
      deployment_id: d.deployment_id,
      team_id: d.team_id,
      criticality,
      windows: [...windows],
      packages: scan ? formatPackagesMap(scan.packages) : [],
      last_scan_day: scan ? scan.day : null,
    };
  }

  formatAdvisory(adv) {
    return {
      advisory_id: adv.advisory_id,
      ecosystem: adv.ecosystem,
      package: adv.package,
      ranges: adv.ranges.map((r) => ({ introduced: r.introduced, fixed: r.fixed })),
      severity: adv.severity,
      likelihood: adv.likelihood,
      published_day: adv.published_day,
      exploited_day: adv.exploited_day,
      amended_day: adv.amended_day,
      withdrawn_day: adv.withdrawn === null ? null : adv.withdrawn.day,
    };
  }

  getExposures({ caller, deploymentId, limit, after, ecosystem = null, asOf = null, known = null }) {
    const depList = deploymentId !== null ? [deploymentId] : this.sortedDeploymentIds;
    const out = [];
    const [afterDep, afterAdv] = after ?? [null, null];
    for (const depId of depList) {
      if (afterDep !== null && depId < afterDep) continue;
      const dep = this.deployments.get(depId);
      if (!dep || (caller.role === 'team' && dep.team_id !== caller.teamId)) continue;

      const { scan, rows } = this._exposuresOf(dep, asOf, known);
      const wanted = rows.filter(({ advisory }) => (ecosystem === null || advisory.ecosystem === ecosystem)
        && (depId !== afterDep || advisory.advisory_id > afterAdv));
      wanted.sort((a, b) => compareStrings(a.advisory.advisory_id, b.advisory.advisory_id));
      for (const row of wanted) {
        if (out.length === limit) return { exposures: out, has_more: true };
        const { advisory } = row;
        const pk = packageKey(advisory.ecosystem, advisory.package);
        out.push({
          deployment_id: depId,
          advisory_id: advisory.advisory_id,
          ecosystem: advisory.ecosystem,
          package: advisory.package,
          version: scan.packages.get(pk),
          via: [...scan.via.get(pk)],
          opened_day: row.openedDay,
          fix_by: row.fixBy,
          exploited: row.exploited,
          overdue: row.overdue,
          accepted_until: row.acceptedUntil,
        });
      }
    }
    return { exposures: out, has_more: false };
  }

  getSummary(asOf = null, known = null) {
    const day = asOf ?? this.highestDay;
    const summary = { day, open_exposures: 0, overdue: 0, exploited_open: 0, risk: 0 };
    for (const dep of this.deployments.values()) {
      const { criticality } = lastOn(dep.settings, day);
      for (const row of this._exposuresOf(dep, asOf, known).rows) {
        summary.open_exposures += 1;
        if (row.overdue) summary.overdue += 1;
        if (row.exploited) summary.exploited_open += 1;
        if (row.acceptedUntil === null) {
          summary.risk += exposureWeight(criticality, row.severity, row.exploited, row.overdue);
        }
      }
    }
    return summary;
  }

  /**
   * Project exact BigInt days into safe Number space for the pure planner,
   * preserving exact day mod 7, exact relative day offsets, freeze containment
   * (even when day is small and freeze bounds are huge), and latest plans per weekday.
   */
  buildPlannerInput(day, slots) {
    const direct = day <= SAFE_PLAN_DAY_MAX;
    const planDay = direct ? Number(day) : BIG_BASE + Number(day % 7n);
    const toDay = direct ? (x) => Number(x) : (x) => mapBigDay(x, day, planDay);

    const advisories = new Map();
    for (const [id, adv] of this.advisories) {
      if (adv.withdrawn !== null) continue;
      advisories.set(id, {
        advisory_id: adv.advisory_id,
        ecosystem: adv.ecosystem,
        package: adv.package,
        ranges: adv.ranges,
        severity: adv.severity,
        likelihood: adv.likelihood,
        published_day: toDay(adv.published_day),
        exploited_day: adv.exploited_day === null ? null : toDay(adv.exploited_day),
      });
    }

    const toEnd = (x) => clampDayAround(x, day, planDay);
    const exposures = new Map();
    for (const [depId, dep] of this.deployments) {
      if (dep.episodes.open.size === 0) continue;
      const mapped = new Map();
      for (const [advId, episode] of dep.episodes.open) {
        const until = this._acceptedUntil(depId, advId, day);
        mapped.set(advId, {
          opened_day: toDay(episode.opened_day),
          fix_by: toDay(episode.opened_day + slaDays(episode.advisory.severity)),
          accepted_until: until === null ? null : toEnd(until),
        });
      }
      exposures.set(depId, mapped);
    }

    const reports = new Map();
    if (direct) {
      for (const [depId, dep] of this.deployments) {
        reports.set(depId, dep.scans.map((scan) => ({
          day: toDay(scan.day), heard: toDay(scan.heard), packages: scan.packages })));
      }
    }

    const freezes = new Map();
    for (const [depId, list] of this.freezes) {
      freezes.set(
        depId,
        list.map((f) => ({
          from: toEnd(f.from),
          until: toEnd(f.until),
        }))
      );
    }

    const plans = new Map();
    if (direct) {
      for (const [d, p] of this.plans) {
        const nd = Number(d);
        plans.set(nd, { day: nd, slots: p.slots, upgrades: p.upgrades });
      }
    } else {
      const latestByWd = new Map();
      for (const p of this.plans.values()) {
        if (p.day < day) {
          const wd = Number(p.day % 7n);
          const prev = latestByWd.get(wd);
          if (!prev || p.day > prev.day) {
            latestByWd.set(wd, p);
          }
        }
      }
      for (const [wd, p] of latestByWd) {
        const mappedDay = BIG_BASE - 7 + wd;
        plans.set(mappedDay, { day: mappedDay, slots: p.slots });
      }
    }

    return {
      day: planDay,
      slots,
      deployments: this.deployments,
      releases: this.releases,
      requires: this.requires,
      yanked: this.yanked,
      freezes,
      advisories,
      exposures,
      plans,
      reports,
    };
  }

  applyEvent(event, { allowStage2 = true, allowStage3 = true, allowStage4 = true } = {}) {
    if (!isPlainObject(event) || typeof event.type !== 'string') {
      throw new Error('invalid event object');
    }

    this.seq += 1;
    switch (event.type) {
      case 'token': {
        const v = validateTokenBody(event.body);
        if (!v.ok) throw new Error(`invalid token event: ${v.message}`);
        const b = v.value;
        if (b.day < this.highestDay) throw new Error('stale token event');
        if (this.seenTokens.has(b.token)) throw new Error('duplicate token in event');
        if (hasOwn(b, 'role')) {
          this._registerToken(b.role, b.role, null, b.token);
        } else {
          if (!this.teams.has(b.team_id)) throw new Error('unknown team in token event');
          this._registerToken(`team:${b.team_id}`, 'team', b.team_id, b.token);
        }
        if (b.day > this.highestDay) this.highestDay = b.day;
        return;
      }

      case 'release': {
        if (!allowStage3 && hasOwn(event.body, 'requires')) {
          throw new Error('stage-3 field in older export');
        }
        const v = validateReleaseBody(event.body);
        if (!v.ok) throw new Error(`invalid release event: ${v.message}`);
        const b = v.value;
        if (!allowStage2 && hasOwn(event.body, 'ecosystem')) {
          throw new Error('stage-2 field in stage-1 export');
        }
        if (b.day < this.highestDay) throw new Error('stale release event');
        const pk = packageKey(b.ecosystem, b.package);
        const vk = versionKey(b.ecosystem, b.version);
        let verMap = this.releaseVersions.get(pk);
        if (!verMap) {
          verMap = new Map();
          this.releaseVersions.set(pk, verMap);
          this.releases.set(pk, []);
        }
        if (verMap.has(vk)) throw new Error('duplicate release in event');
        verMap.set(vk, b.version);
        this.releases.get(pk).push(b.version);
        if (b.requires.length > 0) {
          let reqByVer = this.requires.get(pk);
          if (!reqByVer) {
            reqByVer = new Map();
            this.requires.set(pk, reqByVer);
          }
          reqByVer.set(
            b.version,
            b.requires.map((r) => ({
              package: packageKey(b.ecosystem, r.package),
              range: { introduced: r.range.introduced, fixed: r.range.fixed },
            }))
          );
        }
        if (b.day > this.highestDay) this.highestDay = b.day;
        return;
      }

      case 'yank': {
        if (!allowStage2) throw new Error('yank event not allowed in stage-1 export');
        const v = validateYankBody(event.body);
        if (!v.ok) throw new Error(`invalid yank event: ${v.message}`);
        const b = v.value;
        if (b.day < this.highestDay) throw new Error('stale yank event');
        const released = this.getReleasedVersion(b.ecosystem, b.package, b.version);
        if (released === null) throw new Error('unknown release in yank event');
        const pk = packageKey(b.ecosystem, b.package);
        const vk = versionKey(b.ecosystem, b.version);
        let yankSet = this.yankedKeys.get(pk);
        if (!yankSet) {
          yankSet = new Set();
          this.yankedKeys.set(pk, yankSet);
          this.yanked.set(pk, []);
        }
        if (yankSet.has(vk)) throw new Error('duplicate yank in event');
        yankSet.add(vk);
        this.yanked.get(pk).push(released);
        if (b.day > this.highestDay) this.highestDay = b.day;
        return;
      }

      case 'freeze': {
        if (!allowStage2) throw new Error('freeze event not allowed in stage-1 export');
        const v = validateFreezeBody(event.body);
        if (!v.ok) throw new Error(`invalid freeze event: ${v.message}`);
        const b = v.value;
        if (b.day < this.highestDay) throw new Error('stale freeze event');
        if (!this.deployments.has(b.deployment_id)) {
          throw new Error('unknown deployment in freeze event');
        }
        let list = this.freezes.get(b.deployment_id);
        if (!list) {
          list = [];
          this.freezes.set(b.deployment_id, list);
        }
        list.push({ from: b.from, until: b.until });
        if (b.day > this.highestDay) this.highestDay = b.day;
        return;
      }

      case 'advisory': {
        const v = validateAdvisoryBody(event.body);
        if (!v.ok) throw new Error(`invalid advisory event: ${v.message}`);
        const b = v.value;
        if (!allowStage2 && hasOwn(event.body, 'ecosystem')) {
          throw new Error('stage-2 field in stage-1 export');
        }
        if (b.day < this.highestDay) throw new Error('stale advisory event');
        if (this.advisories.has(b.advisory_id)) throw new Error('duplicate advisory in event');
        const adv = {
          advisory_id: b.advisory_id,
          ecosystem: b.ecosystem,
          package: b.package,
          likelihood: b.likelihood,
          published_day: b.day,
          exploited_day: null,
          flag_day: null,    // the day the exploit was flagged; exploited_day may be earlier
          amended_day: null,
          withdrawn: null,   // { day, seq }
          ranges: b.ranges,  // these two as of now
          severity: b.severity,
          revisions: [{ day: b.day, seq: this.seq, ranges: b.ranges, severity: b.severity, hits: new Map() }],
        };
        this.advisories.set(adv.advisory_id, adv);
        const pk = packageKey(adv.ecosystem, adv.package);
        let list = this.advisoriesByPackage.get(pk);
        if (!list) {
          list = [];
          this.advisoriesByPackage.set(pk, list);
        }
        list.push(adv);

        this._updateAdvisory(adv, b.day);
        if (b.day > this.highestDay) this.highestDay = b.day;
        return;
      }

      case 'exploited': {
        if (typeof event.advisory_id !== 'string') throw new Error('missing advisory_id');
        const v = validateExploitedBody(event.body);
        if (!v.ok) throw new Error(`invalid exploited event: ${v.message}`);
        const b = v.value;
        if (b.day < this.highestDay) throw new Error('stale exploited event');
        const adv = this.advisories.get(event.advisory_id);
        if (!adv) throw new Error('unknown advisory in exploited event');
        if (adv.withdrawn !== null) throw new Error('withdrawn advisory in exploited event');
        if (adv.exploited_day !== null) throw new Error('advisory already exploited');
        if (b.since !== null) {
          if (!allowStage4) throw new Error('stage-4 field in older export');
          if (b.since < adv.published_day) throw new Error('exploited before publication');
        }
        adv.exploited_day = b.since ?? b.day;
        adv.flag_day = b.day;
        if (b.day > this.highestDay) this.highestDay = b.day;
        return;
      }

      case 'amendment':
      case 'withdrawal': {
        if (!allowStage4) throw new Error(`${event.type} event not allowed in older export`);
        const adv = this.advisories.get(event.advisory_id);
        if (!adv) throw new Error(`unknown advisory in ${event.type} event`);
        const v = event.type === 'amendment'
          ? validateAmendmentBody(event.body, adv.ecosystem)
          : validateWithdrawalBody(event.body);
        if (!v.ok) throw new Error(`invalid ${event.type} event: ${v.message}`);
        const b = v.value;
        if (b.day < this.highestDay) throw new Error(`stale ${event.type} event`);
        if (adv.withdrawn !== null) throw new Error(`withdrawn advisory in ${event.type} event`);
        if (event.type === 'amendment') {
          adv.ranges = b.ranges ?? adv.ranges;
          adv.severity = b.severity ?? adv.severity;
          adv.amended_day = b.day;
          adv.revisions.push({
            day: b.day, seq: this.seq, ranges: adv.ranges, severity: adv.severity, hits: new Map() });
        } else {
          adv.withdrawn = { day: b.day, seq: this.seq };
        }
        this._updateAdvisory(adv, b.day);
        if (b.day > this.highestDay) this.highestDay = b.day;
        return;
      }

      case 'acceptance': {
        if (!allowStage4) throw new Error('acceptance event not allowed in older export');
        const v = validateAcceptanceBody(event.body);
        if (!v.ok) throw new Error(`invalid acceptance event: ${v.message}`);
        const b = v.value;
        if (b.day < this.highestDay) throw new Error('stale acceptance event');
        if (!this.deployments.has(b.deployment_id) || !this.isExposed(b.deployment_id, b.advisory_id)) {
          throw new Error('acceptance event without an open exposure');
        }
        if (!this.acceptances.has(b.deployment_id)) this.acceptances.set(b.deployment_id, new Map());
        const byAdvisory = this.acceptances.get(b.deployment_id);
        if (!byAdvisory.has(b.advisory_id)) byAdvisory.set(b.advisory_id, []);
        byAdvisory.get(b.advisory_id).push({ from: b.day, until: b.until });
        if (b.day > this.highestDay) this.highestDay = b.day;
        return;
      }

      case 'scan': {
        if (typeof event.deployment_id !== 'string') throw new Error('missing deployment_id');
        const v = validateScanBody(event.body);
        if (!v.ok) throw new Error(`invalid scan event: ${v.message}`);
        const b = v.value;
        if (!allowStage2) {
          for (const rawItem of event.body.packages) {
            if (hasOwn(rawItem, 'ecosystem')) {
              throw new Error('stage-2 field in stage-1 export');
            }
          }
        }
        if (allowStage4 ? this.isStaleScan(b.day) : b.day < this.highestDay) {
          throw new Error('stale scan event');
        }
        const dep = this.deployments.get(event.deployment_id);
        if (!dep) throw new Error('unknown deployment in scan event');
        for (const item of b.packages) {
          if (this.getReleasedVersion(item.ecosystem, item.package, item.version) === null) {
            throw new Error('unknown release in scan event');
          }
        }

        const nextPkgs = new Map();
        for (const item of b.packages) {
          nextPkgs.set(packageKey(item.ecosystem, item.package), item.version);
        }
        const heard = b.day > this.highestDay ? b.day : this.highestDay;
        this._addScan(dep, {
          day: b.day, seq: this.seq, heard, packages: nextPkgs, via: this._computeVia(nextPkgs) });
        if (b.day > this.highestDay) this.highestDay = b.day;
        return;
      }

      case 'change': {
        if (typeof event.deployment_id !== 'string') throw new Error('missing deployment_id');
        const v = validateChangeBody(event.body);
        if (!v.ok) throw new Error(`invalid change event: ${v.message}`);
        const b = v.value;
        if (b.day < this.highestDay) throw new Error('stale change event');
        const dep = this.deployments.get(event.deployment_id);
        if (!dep) throw new Error('unknown deployment in change event');
        if (hasOwn(b, 'criticality')) dep.criticality = b.criticality;
        if (hasOwn(b, 'windows')) dep.windows = [...b.windows];
        dep.settings.push({ day: b.day, criticality: dep.criticality, windows: dep.windows });
        if (b.day > this.highestDay) this.highestDay = b.day;
        return;
      }

      case 'plan': {
        const v = validatePlanBody(event.body);
        if (!v.ok) throw new Error(`invalid plan event: ${v.message}`);
        const b = v.value;
        if (b.day < this.highestDay) throw new Error('stale plan event');
        if (this.plans.has(b.day)) throw new Error('duplicate plan day');
        if (!Array.isArray(event.upgrades)) throw new Error('missing plan upgrades');
        for (const u of event.upgrades) {
          if (!isPlainObject(u)) throw new Error('invalid upgrade entry in plan event');
          const keyCount = Object.keys(u).length;
          if (keyCount === 3) {
            if (
              !isNonEmptyString(u.deployment_id) ||
              !isNonEmptyString(u.package) ||
              !isNonEmptyString(u.version)
            ) {
              throw new Error('invalid upgrade entry in plan event');
            }
          } else if (allowStage2 && keyCount === 4) {
            if (
              !isNonEmptyString(u.deployment_id) ||
              !isValidEcosystem(u.ecosystem) ||
              !isNonEmptyString(u.package) ||
              !isNonEmptyString(u.version)
            ) {
              throw new Error('invalid upgrade entry in plan event');
            }
          } else {
            throw new Error('invalid upgrade entry in plan event');
          }
        }
        this.plans.set(b.day, { day: b.day, slots: b.slots, upgrades: event.upgrades });
        if (b.day > this.highestDay) this.highestDay = b.day;
        return;
      }

      default:
        throw new Error(`unknown event type: ${event.type}`);
    }
  }

  applyLogEntry(entry, options = {}) {
    if (!isPlainObject(entry)) throw new Error('log entry must be an object');
    const keys = Object.keys(entry);
    const expected = ['caller', 'key', 'path', 'bodyHash', 'status', 'response', 'event'];
    if (keys.length !== expected.length) throw new Error('unexpected log entry fields');
    for (const k of expected) {
      if (!hasOwn(entry, k)) throw new Error(`missing log entry field ${k}`);
    }
    if (!isNonEmptyString(entry.caller)) throw new Error('invalid log caller');
    if (!isNonEmptyString(entry.key) || entry.key.length > 200) throw new Error('invalid log key');
    if (!isNonEmptyString(entry.path)) throw new Error('invalid log path');
    if (!isNonEmptyString(entry.bodyHash)) throw new Error('invalid log bodyHash');
    const status = toBoundedInt(entry.status, 200, 599);
    if (status === null) {
      throw new Error('invalid log status');
    }
    if (!isPlainObject(entry.response)) throw new Error('invalid log response');
    if (this.lookupIdempotency(entry.caller, entry.key) !== null) {
      throw new Error('duplicate idempotency key in log');
    }

    if (entry.event !== null) {
      this.applyEvent(entry.event, options);
    }
    this.recordIdempotency(
      entry.caller,
      entry.key,
      entry.path,
      entry.bodyHash,
      status,
      entry.response
    );
  }
}
