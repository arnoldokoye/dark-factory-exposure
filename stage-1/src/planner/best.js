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
import { compareVersions } from '../versions.js';
import { buildCatalog, covers, oldestCloser } from './catalog.js';
import { EXPLOITED_FACTOR, OVERDUE_FACTOR, byText, inWindow } from './common.js';

const WEEK = 7;                  // lookahead: every deployment has a window within a week
const EXPLOIT_DELAY = 10;        // days; scale of the delay from publication to first exploit
const FIX_DELAY = 2;             // days from an advisory to the release of its announced fix
const LONGEST_LIFE = 40;         // days an upgrade's saving counts at most
const PRIOR = 0.5;               // weight of the all-package average in a package's advisory rate
const PRICE_ROUNDS = 8;
const UNITS = 1e6;               // week totals are whole millionths, so sums are exact in any order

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

const unitsOf = (days) => Math.round(sum(days) * UNITS);

/** Adds `amount` to `steps` where `spans` begin and takes it off where they end. */
function addSpans(steps, spans, amount) {
  for (const [from, to] of spans) {
    steps[from] += amount;
    steps[to] -= amount;
  }
}

/** What the plan needs to know of one package, shared by every deployment that runs it. */
function packageModel({ versions, index }, advisories, spans, day) {
  const newest = versions.length - 1;
  const steps = new Float64Array(versions.length + 1);
  const rows = advisories.map((advisory) => {
    // as for an exposure that opens today: it is not overdue within the week
    const fresh = exploitFactors(advisory, day).map((factor) => advisory.severity * factor);
    const row = { advisory, fresh, total: unitsOf(fresh), late: [], spans: spans.get(advisory.advisory_id) };
    row.fixAnnounced = covers(row.spans, newest) && advisory.ranges.some(
      ({ fixed }) => fixed !== null && compareVersions(fixed, versions[newest]) > 0);
    addSpans(steps, row.spans, row.total);
    return row;
  });
  const hits = new Map();
  const hitting = (at) => {        // the advisories that cover the release at position `at`
    if (!hits.has(at)) hits.set(at, rows.filter((row) => covers(row.spans, at)));
    return hits.get(at);
  };
  return { versions, index, rows, steps, hitting };
}

/** `row` for an exposure that is or falls overdue this week, else `row` itself. The variants, one
 *  per day of the week on which that starts, are shared by all deployments. */
function rowFor(row, exposure, day) {
  if (!exposure || exposure.fix_by >= day + WEEK - 1) return row;
  const start = Math.max(0, exposure.fix_by + 1 - day);
  if (!row.late[start]) {
    const days = row.fresh.map((weight, ahead) => (ahead >= start ? weight * OVERDUE_FACTOR : weight));
    row.late[start] = { ...row, fresh: days, total: unitsOf(days) };
  }
  return row.late[start];
}

/** The best upgrade of one package on one deployment, or null when none is worth proposing. */
function candidate(model, deployment, packageName, open, day) {
  const from = model.index.get(deployment.packages.get(packageName));
  const newest = model.versions.length - 1;
  if (from === undefined || from === newest || !model.hitting(from).length) return null;

  // the shared picture, corrected for the exposures here that are or fall overdue this week
  const late = new Map();
  let steps = model.steps;
  for (const row of model.hitting(from)) {
    const here = rowFor(row, open.get(row.advisory.advisory_id), day);
    if (here === row) continue;
    late.set(row, here);
    if (steps === model.steps) steps = model.steps.slice();
    addSpans(steps, row.spans, here.total - row.total);
  }
  const local = (rows) => (late.size ? rows.map((row) => late.get(row) ?? row) : rows);

  let now = 0;
  let to = -1;
  let left = Infinity;
  for (let i = 0, covering = 0; i <= newest; i += 1) {
    covering += steps[i];
    if (i === from) now = covering;
    if (i > from && covering <= left) { left = covering; to = i; }   // on a tie, the newest
  }

  // savings[t]: weight saved over the rest of the week when the upgrade is made in t days
  const before = local(model.hitting(from));
  const savings = (rows) => {
    const after = local(rows);
    const daily = new Array(WEEK).fill(0);
    for (const row of before) for (let t = 0; t < WEEK; t += 1) daily[t] += row.fresh[t];
    for (const row of after) for (let t = 0; t < WEEK; t += 1) daily[t] -= row.fresh[t];
    const saved = daily.reduce((total, w) => total + w, 0) / WEEK;
    const remaining = after.reduce((total, row) => total + row.total, 0) / UNITS / WEEK;
    const life = saved <= 0 ? 1
      : 1 / (1 / LONGEST_LIFE + model.pressure / saved + remaining / saved / WEEK);
    const result = new Array(WEEK + 1).fill(0);
    for (let t = WEEK - 1; t >= 0; t -= 1) {
      result[t] = result[t + 1] + daily[t] * deployment.criticality * life;
    }
    return result.slice(0, WEEK);
  };

  const today = savings(model.hitting(to));
  const later = [...today];
  const awaited = model.hitting(from).filter((row) => row.fixAnnounced);
  if (awaited.length) {
    const ready = Math.max(...awaited.map((row) =>
      Math.max(1, row.advisory.published_day + FIX_DELAY - day)));
    const complete = savings(model.hitting(newest).filter((row) => !row.fixAnnounced));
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
    const weekday = ((plan.day % WEEK) + WEEK) % WEEK;   // a shifted day may be negative
    if (plan.day < day && plan.day >= (latest.get(weekday)?.[0] ?? -Infinity)) {
      latest.set(weekday, [plan.day, plan.slots]);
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

export function planBest(input, catalog = buildCatalog(input)) {
  const { day, slots, deployments, releases, advisories, exposures, plans } = input;
  if (slots === 0) return [];
  const published = new Map();
  for (const advisory of advisories.values()) {
    if (!published.has(advisory.package)) published.set(advisory.package, []);
    published.get(advisory.package).push(advisory);
  }
  const meanSeverity = sum([...advisories.values()].map((a) => a.severity)) / Math.max(1, advisories.size);
  let first = day;                 // rates count from the first advisory, not from day 0
  for (const advisory of advisories.values()) first = Math.min(first, advisory.published_day);
  const usual = advisories.size / Math.max(1, releases.size);

  const models = new Map();
  for (const [name, listed] of catalog.packages) {
    const known = published.get(name) ?? [];
    const model = packageModel(listed, known, catalog.spans, day);
    // severity a day this package's advisories are expected to add
    model.pressure = meanSeverity * (known.length + PRIOR * usual) / ((1 + PRIOR) * (day - first + 1));
    models.set(name, model);
  }

  const jobs = [];
  for (const deployment of deployments.values()) {
    const days = [];
    for (let t = 0; t < WEEK; t += 1) if (inWindow(deployment, day + t)) days.push(t);
    const open = exposures.get(deployment.deployment_id) ?? new Map();
    for (const name of deployment.packages.keys()) {
      const model = models.get(name);
      const job = model && candidate(model, deployment, name, open, day);
      if (job) jobs.push({ ...job, days });
    }
  }

  const prices = slotPrices(jobs, expectedSlots(day, slots, plans));
  const ranked = jobs.filter((job) => job.days[0] === 0 && (job.gain > 0 || closes(job, input, catalog)));
  for (const job of ranked) job.rank = job.today - alternative(job, prices, 0);
  ranked.sort((a, b) => b.rank - a.rank || b.today - a.today
    || byText(a.deployment_id, b.deployment_id) || byText(a.package, b.package));
  return ranked.slice(0, slots)
    .map(({ deployment_id, package: name, version }) => ({ deployment_id, package: name, version }));
}

/** Whether some allowed upgrade of the job's package closes an open exposure (rule 4). */
function closes(job, { deployments, advisories, exposures }, catalog) {
  const running = deployments.get(job.deployment_id).packages.get(job.package);
  return [...(exposures.get(job.deployment_id)?.keys() ?? [])].some((id) => {
    const advisory = advisories.get(id);
    return advisory.package === job.package
      && oldestCloser(catalog, running, advisory) !== null;
  });
}
