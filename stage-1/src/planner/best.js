// The improved policy. Slots are the scarce resource, so it ranks whole upgrades, not single
// exposures, by what a slot spent today saves compared with spending it later:
//
//  1. Saving. An upgrade's daily saving is the weight of every advisory it leaves behind minus
//     those it lands in, with the chance of a coming exploit (x10) and known fix-by days (x5).
//  2. Lifetime. A package that attracts advisories often needs another slot soon, so its saving
//     lasts less long; so does an upgrade that leaves weight open. `lifetime` turns that into days.
//  3. Waiting. Each candidate may instead go on one of its later windows this week. Slots of the
//     coming days get prices at which demand meets supply; today's rank is the saving now minus the best
//     alternative at those prices. A one-day-a-week deployment thus outranks an equal daily one.
//  4. Announced fixes. When an advisory names a fix that is not released yet, waiting for it closes
//     everything with one slot instead of two.
//
// The slots of coming days are not known; the model takes those of the latest plan on the same day
// of the week, or else the average seen so far. Work is bounded by counts, never by a clock, so a plan is reproducible.
import { compareVersions, inside } from '../versions.js';
import {
  EXPLOITED_FACTOR, OVERDUE_FACTOR, byText, daysToFix, inWindow, oldestCloser,
} from './common.js';

const WEEK = 7;                  // lookahead: every deployment has a window within a week
const EXPLOIT_DELAY = 10;        // days; scale of the delay from publication to first exploit
const FIX_DELAY = 2;             // days from an advisory to the release of its announced fix
const LONGEST_LIFE = 40;         // days an upgrade's saving counts at most
const PRIOR = 0.5;               // weight of the all-package average in a package's advisory rate
const PRICE_ROUNDS = 8;

const sum = (values) => values.reduce((total, value) => total + value, 0);

/** Expected exploit factor of `advisory` on each of the next seven days, given it is not
 *  exploited so far. `likelihood` is the chance it ever is. */
function exploitFactors(advisory, day) {
  if (advisory.exploited_day !== null) return new Array(WEEK).fill(EXPLOITED_FACTOR);
  const chance = advisory.likelihood / 1000;
  const age = day - advisory.published_day;
  const survives = (days) => Math.exp(-days / EXPLOIT_DELAY);
  const unexploited = 1 - chance * (1 - survives(age));
  return Array.from({ length: WEEK }, (_, ahead) => (unexploited <= 0 ? EXPLOITED_FACTOR
    : 1 + (EXPLOITED_FACTOR - 1) * chance * (survives(age) - survives(age + ahead)) / unexploited));
}

/** What the plan needs to know of one package, shared by every deployment that runs it. */
function packageModel(released, advisories, day) {
  const versions = [...released].sort(compareVersions);
  const newest = versions.at(-1);
  const rows = advisories.map((advisory) => {
    const factors = exploitFactors(advisory, day);
    return {
      advisory,
      factors,
      // not open yet, it would open today and could be overdue only after `daysToFix`
      fresh: factors.map((f) => advisory.severity * f),
      fixAnnounced: inside(newest, advisory.ranges) && advisory.ranges.some(
        (range) => range.fixed !== null && compareVersions(range.fixed, newest) > 0),
    };
  });
  return {
    versions, rows, index: new Map(versions.map((version, i) => [version, i])),
    hits: versions.map((version) => rows.filter((row) => inside(version, row.advisory.ranges))),
  };
}

/** Daily weight per unit of criticality over the coming week of one advisory on a deployment. */
function weekOf(row, exposure, day) {
  if (!exposure || exposure.fix_by >= day + WEEK - 1) return row.fresh;
  return row.fresh.map((weight, ahead) => (day + ahead > exposure.fix_by
    ? weight * OVERDUE_FACTOR : weight));
}

/** The best upgrade of one package on one deployment, or null when none is worth proposing. */
function candidate(model, deployment, packageName, open, day, pressure) {
  const from = model.index.get(deployment.packages.get(packageName));
  if (from === undefined || from === model.versions.length - 1 || !model.hits[from].length) return null;

  const weeks = new Map();
  const week = (row) => {
    let found = weeks.get(row);
    if (!found) {
      const days = weekOf(row, open.get(row.advisory.advisory_id), day);
      found = { days, total: sum(days) };
      weeks.set(row, found);
    }
    return found;
  };
  const totalOf = (rows) => rows.reduce((total, row) => total + week(row).total, 0);

  const now = totalOf(model.hits[from]);
  let to = -1;
  let left = Infinity;
  for (let i = model.versions.length - 1; i > from; i -= 1) {   // on a tie, the newest
    const total = totalOf(model.hits[i]);
    if (total < left) { left = total; to = i; }
  }

  // savings[t]: weight saved over the rest of the week when the upgrade is made in t days
  const savings = (after) => {
    const daily = new Array(WEEK).fill(0);
    for (const row of model.hits[from]) week(row).days.forEach((w, t) => { daily[t] += w; });
    for (const row of after) week(row).days.forEach((w, t) => { daily[t] -= w; });
    const saved = daily.reduce((total, w) => total + w, 0) / WEEK;
    const remaining = after.reduce((total, row) => total + week(row).total, 0) / WEEK;
    const life = saved <= 0 ? 1
      : 1 / (1 / LONGEST_LIFE + pressure / saved + remaining / saved / WEEK);
    const result = new Array(WEEK + 1).fill(0);
    for (let t = WEEK - 1; t >= 0; t -= 1) {
      result[t] = result[t + 1] + daily[t] * deployment.criticality * life;
    }
    return result.slice(0, WEEK);
  };

  const today = savings(model.hits[to]);
  const later = [...today];
  const awaited = model.hits[from].filter((row) => row.fixAnnounced);
  if (awaited.length) {
    const ready = Math.max(...awaited.map((row) =>
      Math.max(1, row.advisory.published_day + FIX_DELAY - day)));
    const complete = savings(model.hits.at(-1).filter((row) => !row.fixAnnounced));
    for (let t = ready; t < WEEK; t += 1) later[t] = Math.max(later[t], complete[t]);
  }
  return {
    deployment_id: deployment.deployment_id, package: packageName, version: model.versions[to],
    gain: now - left, today: today[0], later,
  };
}

/** The best net saving of waiting for one of the days in `job.days` other than `except`. */
function alternative(job, prices, except) {
  let best = 0;
  for (const t of job.days) {
    if (t !== except) best = Math.max(best, job.later[t] - prices[t]);
  }
  return best;
}

/** Slots to expect on each of the next seven days, from the plans made so far. */
function expectedSlots(day, slots, plans) {
  const latest = new Map();        // day of the week -> [day, slots] of its latest plan
  for (const plan of plans?.values() ?? []) {
    if (plan.day < day && plan.day >= (latest.get(plan.day % WEEK)?.[0] ?? 0)) {
      latest.set(plan.day % WEEK, [plan.day, plan.slots]);
    }
  }
  latest.set(day % WEEK, [day, slots]);
  const average = Math.floor(sum([...latest.values()].map(([, count]) => count)) / latest.size);
  return Array.from({ length: WEEK }, (_, t) => latest.get((day + t) % WEEK)?.[1] ?? average);
}

/** Prices of the coming days' slots at which no more jobs want a day than it has slots. */
function slotPrices(jobs, slots) {
  const prices = new Array(WEEK).fill(0);
  const byDay = prices.map((_, t) => jobs.filter((job) => job.days.includes(t)));
  for (let round = 0; round < PRICE_ROUNDS; round += 1) {
    for (let t = WEEK - 1; t >= 0; t -= 1) {
      const bids = byDay[t].map((job) =>
        (t ? job.later[t] : job.today) - alternative(job, prices, t)).filter((bid) => bid > 0);
      prices[t] = bids.length > slots[t] ? Float64Array.from(bids).sort()[bids.length - 1 - slots[t]] : 0;
    }
  }
  return prices;
}

export function planBest(input) {
  const { day, slots, deployments, releases, advisories, exposures, plans } = input;
  if (slots === 0) return [];
  const published = new Map();
  for (const advisory of advisories.values()) {
    if (!published.has(advisory.package)) published.set(advisory.package, []);
    published.get(advisory.package).push(advisory);
  }
  const meanSeverity = sum([...advisories.values()].map((a) => a.severity)) / Math.max(1, advisories.size);
  const usual = advisories.size / Math.max(1, releases.size);

  const models = new Map();
  for (const [name, released] of releases) {
    const known = published.get(name) ?? [];
    const model = packageModel(released, known, day);
    // severity a day this package's advisories are expected to add
    model.pressure = meanSeverity * (known.length + PRIOR * usual) / ((1 + PRIOR) * (day + 1));
    models.set(name, model);
  }

  const jobs = [];
  for (const deployment of deployments.values()) {
    const days = [];
    for (let t = 0; t < WEEK; t += 1) if (inWindow(deployment, day + t)) days.push(t);
    const open = exposures.get(deployment.deployment_id) ?? new Map();
    for (const name of deployment.packages.keys()) {
      const model = models.get(name);
      const job = model && candidate(model, deployment, name, open, day, model.pressure);
      if (job) jobs.push({ ...job, days });
    }
  }

  const prices = slotPrices(jobs, expectedSlots(day, slots, plans));
  const ranked = jobs.filter((job) => job.days[0] === 0 && (job.gain > 0 || closes(job, input)));
  for (const job of ranked) job.rank = job.today - alternative(job, prices, 0);
  ranked.sort((a, b) => b.rank - a.rank || b.today - a.today
    || byText(a.deployment_id, b.deployment_id) || byText(a.package, b.package));
  return ranked.slice(0, slots)
    .map(({ deployment_id, package: name, version }) => ({ deployment_id, package: name, version }));
}

/** Whether some allowed upgrade of the job's package closes an open exposure (rule 4). */
function closes(job, { deployments, releases, advisories, exposures }) {
  const running = deployments.get(job.deployment_id).packages.get(job.package);
  return [...(exposures.get(job.deployment_id)?.keys() ?? [])].some((id) => {
    const advisory = advisories.get(id);
    return advisory.package === job.package
      && oldestCloser(releases.get(job.package), running, advisory) !== null;
  });
}
