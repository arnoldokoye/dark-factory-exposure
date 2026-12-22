import {
  inside,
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
  validateAdvisoryBody,
  validateChangeBody,
  validateExploitedBody,
  validateFreezeBody,
  validatePlanBody,
  validateReleaseBody,
  validateScanBody,
  validateTokenBody,
  validateYankBody,
} from './validate.js';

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

export function exposureWeight(criticality, severity, exploitedDay, fixBy, day) {
  const multExp = (exploitedDay !== null && exploitedDay <= day) ? 10n : 1n;
  const multOver = day > fixBy ? 5n : 1n;
  return BigInt(criticality) * BigInt(severity) * multExp * multOver;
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

function latestSnapshotAtOrBefore(history, day) {
  let lo = 0;
  let hi = history.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (history[mid].day <= day) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return history[ans];
}

function lastDayAtOrBefore(days, day) {
  if (!days || days.length === 0) return null;
  let lo = 0;
  let hi = days.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (days[mid] <= day) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans >= 0 ? days[ans] : null;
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
    this.exposures = new Map();
    this.sortedExposureKeys = new Map();
    this.exposureOpenings = new Map(); // Map(depId -> Map(advId -> BigInt[]))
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
      const emptyPkgs = new Map();
      const emptyVia = new Map();
      const initialWins = [...d.windows];
      s.deployments.set(d.deployment_id, {
        deployment_id: d.deployment_id,
        team_id: d.team_id,
        criticality: d.criticality,
        windows: initialWins,
        packages: emptyPkgs, // Map(packageKey -> versionText as scanned)
        via: emptyVia,       // Map(packageKey -> string[] sorted bare top-level package names)
        last_scan_day: null,
        history: [
          {
            day: -1n,
            criticality: d.criticality,
            windows: initialWins,
            packages: emptyPkgs,
            via: emptyVia,
            last_scan_day: null,
          },
        ],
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

  _recordDeploymentSnapshot(dep, day) {
    const snap = {
      day,
      criticality: dep.criticality,
      windows: dep.windows,
      packages: dep.packages,
      via: dep.via,
      last_scan_day: dep.last_scan_day,
    };
    const hist = dep.history;
    if (hist[hist.length - 1].day === day) {
      hist[hist.length - 1] = snap;
    } else {
      hist.push(snap);
    }
  }

  _recordOpening(depId, advId, day) {
    let depMap = this.exposureOpenings.get(depId);
    if (!depMap) {
      depMap = new Map();
      this.exposureOpenings.set(depId, depMap);
    }
    let days = depMap.get(advId);
    if (!days) {
      depMap.set(advId, [day]);
    } else if (days[days.length - 1] !== day) {
      days.push(day);
    }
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
    const src = asOf === null ? d : latestSnapshotAtOrBefore(d.history, asOf);
    return {
      deployment_id: d.deployment_id,
      team_id: d.team_id,
      criticality: src.criticality,
      windows: [...src.windows],
      packages: formatPackagesMap(src.packages),
      last_scan_day: src.last_scan_day,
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
    };
  }

  _getSortedAdvIds(depId) {
    let keys = this.sortedExposureKeys.get(depId);
    if (!keys) {
      const expMap = this.exposures.get(depId);
      if (!expMap || expMap.size === 0) return [];
      keys = Array.from(expMap.keys()).sort(compareStrings);
      this.sortedExposureKeys.set(depId, keys);
    }
    return keys;
  }

  getExposures({ caller, deploymentId, limit, after, ecosystem = null, asOf = null }) {
    const depList = deploymentId !== null ? [deploymentId] : this.sortedDeploymentIds;
    const out = [];
    const afterDep = after ? after[0] : null;
    const afterAdv = after ? after[1] : null;

    if (asOf === null) {
      const day = this.highestDay;
      for (const depId of depList) {
        if (afterDep !== null && depId < afterDep) continue;
        const dep = this.deployments.get(depId);
        if (!dep) continue;
        if (caller.role === 'team' && dep.team_id !== caller.teamId) continue;

        const expMap = this.exposures.get(depId);
        if (!expMap || expMap.size === 0) continue;

        const advIds = this._getSortedAdvIds(depId);
        const sameDep = afterDep !== null && depId === afterDep;

        for (const advId of advIds) {
          if (sameDep && advId <= afterAdv) continue;
          const exp = expMap.get(advId);
          if (ecosystem !== null && exp.ecosystem !== ecosystem) continue;
          if (out.length === limit) {
            return { exposures: out, has_more: true };
          }
          const adv = this.advisories.get(advId);
          const via = dep.via.get(packageKey(exp.ecosystem, exp.package));
          out.push({
            deployment_id: exp.deployment_id,
            advisory_id: exp.advisory_id,
            ecosystem: exp.ecosystem,
            package: exp.package,
            version: exp.version,
            via: via ? [...via] : [],
            opened_day: exp.opened_day,
            fix_by: exp.fix_by,
            exploited: adv.exploited_day !== null,
            overdue: day > exp.fix_by,
          });
        }
      }
      return { exposures: out, has_more: false };
    }

    const pkgCache = new Map();
    for (const depId of depList) {
      if (afterDep !== null && depId < afterDep) continue;
      const dep = this.deployments.get(depId);
      if (!dep) continue;
      if (caller.role === 'team' && dep.team_id !== caller.teamId) continue;

      const snap = latestSnapshotAtOrBefore(dep.history, asOf);
      if (snap.packages.size === 0) continue;

      const matched = [];
      for (const [pk, ver] of snap.packages.entries()) {
        const cacheKey = `${pk}\0${ver}`;
        let matchedAdvs = pkgCache.get(cacheKey);
        if (matchedAdvs === undefined) {
          const advList = this.advisoriesByPackage.get(pk);
          if (!advList) {
            matchedAdvs = null;
          } else {
            matchedAdvs = [];
            for (let i = 0; i < advList.length; i++) {
              const adv = advList[i];
              if (ecosystem !== null && adv.ecosystem !== ecosystem) continue;
              if (adv.published_day > asOf) continue;
              if (!inside(adv.ecosystem, ver, adv.ranges)) continue;
              matchedAdvs.push(adv);
            }
          }
          pkgCache.set(cacheKey, matchedAdvs);
        }
        if (!matchedAdvs || matchedAdvs.length === 0) continue;
        for (let i = 0; i < matchedAdvs.length; i++) {
          matched.push({ adv: matchedAdvs[i], pk, ver });
        }
      }
      if (matched.length === 0) continue;

      matched.sort((a, b) => compareStrings(a.adv.advisory_id, b.adv.advisory_id));
      const sameDep = afterDep !== null && depId === afterDep;
      const depOpenings = this.exposureOpenings.get(depId);

      for (let i = 0; i < matched.length; i++) {
        const { adv, pk, ver } = matched[i];
        if (sameDep && adv.advisory_id <= afterAdv) continue;
        if (out.length === limit) {
          return { exposures: out, has_more: true };
        }
        const openedDay = lastDayAtOrBefore(depOpenings ? depOpenings.get(adv.advisory_id) : null, asOf);
        const fixBy = openedDay + slaDays(adv.severity);
        const via = snap.via.get(pk);
        out.push({
          deployment_id: depId,
          advisory_id: adv.advisory_id,
          ecosystem: adv.ecosystem,
          package: adv.package,
          version: ver,
          via: via ? [...via] : [],
          opened_day: openedDay,
          fix_by: fixBy,
          exploited: adv.exploited_day !== null && adv.exploited_day <= asOf,
          overdue: asOf > fixBy,
        });
      }
    }

    return { exposures: out, has_more: false };
  }

  getSummary(asOf = null) {
    let openExposures = 0;
    let overdue = 0;
    let exploitedOpen = 0;
    let risk = 0n;

    if (asOf === null) {
      const day = this.highestDay;
      for (const [depId, expMap] of this.exposures.entries()) {
        const dep = this.deployments.get(depId);
        const crit = dep.criticality;
        for (const [advId, exp] of expMap.entries()) {
          const adv = this.advisories.get(advId);
          openExposures++;
          const isOverdue = day > exp.fix_by;
          const isExploited = adv.exploited_day !== null;
          if (isOverdue) overdue++;
          if (isExploited) exploitedOpen++;
          risk += exposureWeight(crit, adv.severity, adv.exploited_day, exp.fix_by, day);
        }
      }
      return {
        day,
        open_exposures: openExposures,
        overdue,
        exploited_open: exploitedOpen,
        risk,
      };
    }

    const pkgCache = new Map();
    for (const depId of this.sortedDeploymentIds) {
      const dep = this.deployments.get(depId);
      const snap = latestSnapshotAtOrBefore(dep.history, asOf);
      if (snap.packages.size === 0) continue;
      const crit = snap.criticality;
      const depOpenings = this.exposureOpenings.get(depId);

      for (const [pk, ver] of snap.packages.entries()) {
        const cacheKey = `${pk}\0${ver}`;
        let matchedAdvs = pkgCache.get(cacheKey);
        if (matchedAdvs === undefined) {
          const advList = this.advisoriesByPackage.get(pk);
          if (!advList) {
            matchedAdvs = null;
          } else {
            matchedAdvs = [];
            for (let i = 0; i < advList.length; i++) {
              const adv = advList[i];
              if (adv.published_day > asOf) continue;
              if (!inside(adv.ecosystem, ver, adv.ranges)) continue;
              matchedAdvs.push(adv);
            }
          }
          pkgCache.set(cacheKey, matchedAdvs);
        }
        if (!matchedAdvs || matchedAdvs.length === 0) continue;
        for (let i = 0; i < matchedAdvs.length; i++) {
          const adv = matchedAdvs[i];
          const openedDay = lastDayAtOrBefore(depOpenings ? depOpenings.get(adv.advisory_id) : null, asOf);
          const fixBy = openedDay + slaDays(adv.severity);
          openExposures++;
          if (asOf > fixBy) overdue++;
          if (adv.exploited_day !== null && adv.exploited_day <= asOf) exploitedOpen++;
          risk += exposureWeight(crit, adv.severity, adv.exploited_day, fixBy, asOf);
        }
      }
    }

    return {
      day: asOf,
      open_exposures: openExposures,
      overdue,
      exploited_open: exploitedOpen,
      risk,
    };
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

    const exposures = new Map();
    for (const [depId, expMap] of this.exposures) {
      const mapped = new Map();
      for (const [advId, exp] of expMap) {
        mapped.set(advId, {
          opened_day: toDay(exp.opened_day),
          fix_by: toDay(exp.fix_by),
        });
      }
      exposures.set(depId, mapped);
    }

    const freezes = new Map();
    for (const [depId, list] of this.freezes) {
      freezes.set(
        depId,
        list.map((f) => ({
          from: clampDayAround(f.from, day, planDay),
          until: clampDayAround(f.until, day, planDay),
        }))
      );
    }

    const plans = new Map();
    if (direct) {
      for (const [d, p] of this.plans) {
        const nd = Number(d);
        plans.set(nd, { day: nd, slots: p.slots });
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
    };
  }

  applyEvent(event, { allowStage2 = true, allowStage3 = true } = {}) {
    if (!isPlainObject(event) || typeof event.type !== 'string') {
      throw new Error('invalid event object');
    }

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
          ranges: b.ranges.map((r) => ({ introduced: r.introduced, fixed: r.fixed })),
          severity: b.severity,
          likelihood: b.likelihood,
          published_day: b.day,
          exploited_day: null,
        };
        this.advisories.set(adv.advisory_id, adv);
        const pk = packageKey(adv.ecosystem, adv.package);
        let list = this.advisoriesByPackage.get(pk);
        if (!list) {
          list = [];
          this.advisoriesByPackage.set(pk, list);
        }
        list.push(adv);

        const fixBy = b.day + slaDays(adv.severity);
        for (const dep of this.deployments.values()) {
          const ver = dep.packages.get(pk);
          if (ver !== undefined && inside(adv.ecosystem, ver, adv.ranges)) {
            let expMap = this.exposures.get(dep.deployment_id);
            if (!expMap) {
              expMap = new Map();
              this.exposures.set(dep.deployment_id, expMap);
            }
            expMap.set(adv.advisory_id, {
              deployment_id: dep.deployment_id,
              advisory_id: adv.advisory_id,
              ecosystem: adv.ecosystem,
              package: adv.package,
              version: ver,
              opened_day: b.day,
              fix_by: fixBy,
            });
            this._recordOpening(dep.deployment_id, adv.advisory_id, b.day);
            this.sortedExposureKeys.delete(dep.deployment_id);
          }
        }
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
        if (adv.exploited_day !== null) throw new Error('advisory already exploited');
        adv.exploited_day = b.day;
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
        if (b.day < this.highestDay) throw new Error('stale scan event');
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
        const nextVia = this._computeVia(nextPkgs);
        dep.packages = nextPkgs;
        dep.via = nextVia;
        dep.last_scan_day = b.day;
        this._recordDeploymentSnapshot(dep, b.day);

        const prevExps = this.exposures.get(dep.deployment_id);
        const nextExps = new Map();
        for (const [pk, ver] of nextPkgs.entries()) {
          const advList = this.advisoriesByPackage.get(pk);
          if (!advList) continue;
          for (const adv of advList) {
            if (inside(adv.ecosystem, ver, adv.ranges)) {
              const existing = prevExps ? prevExps.get(adv.advisory_id) : undefined;
              if (existing) {
                nextExps.set(adv.advisory_id, {
                  deployment_id: dep.deployment_id,
                  advisory_id: adv.advisory_id,
                  ecosystem: adv.ecosystem,
                  package: adv.package,
                  version: ver,
                  opened_day: existing.opened_day,
                  fix_by: existing.fix_by,
                });
              } else {
                nextExps.set(adv.advisory_id, {
                  deployment_id: dep.deployment_id,
                  advisory_id: adv.advisory_id,
                  ecosystem: adv.ecosystem,
                  package: adv.package,
                  version: ver,
                  opened_day: b.day,
                  fix_by: b.day + slaDays(adv.severity),
                });
                this._recordOpening(dep.deployment_id, adv.advisory_id, b.day);
              }
            }
          }
        }

        if (nextExps.size > 0) {
          this.exposures.set(dep.deployment_id, nextExps);
        } else {
          this.exposures.delete(dep.deployment_id);
        }
        this.sortedExposureKeys.delete(dep.deployment_id);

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
        this._recordDeploymentSnapshot(dep, b.day);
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
        this.plans.set(b.day, { day: b.day, slots: b.slots });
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
