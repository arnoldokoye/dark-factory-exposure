// The improved policy. Slots are the scarce resource, so it ranks what a slot buys: one upgrade of
// a `plain` package, or one version of another package on every deployment that gains from it.
// An upgrade is worth what making it today saves compared with making it later:
//
//  1. Saving. An upgrade's daily saving is the weight of every advisory it leaves behind minus
//     those it lands in, with the chance of a coming exploit (x10) and known fix-by days (x5).
//  2. Lifetime. A package that attracts advisories often needs another slot soon, so its saving
//     lasts less long; so does an upgrade that leaves weight open. `life` turns that into days.
//  3. Waiting. Each upgrade may instead go on one of its later open days this week. Slots of the
//     coming days get prices at which demand meets supply, and the deployments that could share a
//     slot share its price. Today's rank is the saving now minus the best alternative.
//  4. Announced fixes. When an advisory names a fix that is not released yet, waiting for it closes
//     everything with one slot instead of two.
//
// What a slot already pays for is then used in full: every deployment that gains anything joins it,
// and so does one that is merely behind, since advisories mostly hit old releases. Slots nothing
// needs go to such preventive upgrades too.
//
// The slots of coming days are not known; the model takes those of the latest plan on the same day
// of the week, or else the average seen so far. Work is bounded by counts, never by a clock, so a
// plan is reproducible.
import { compareVersions, packageKey } from '../versions.js';
import { buildCatalog, covers, oldestCloser, positionOf, upgradeTo } from './catalog.js';
import { EXPLOITED_FACTOR, OVERDUE_FACTOR, byText, isOpen } from './common.js';

const WEEK = 7;                  // lookahead: every deployment has a window within a week
const EXPLOIT_DELAY = 10;        // days; scale of the delay from publication to first exploit
const FIX_DELAY = 2;             // days from an advisory to the release of its announced fix
const LONGEST_LIFE = 40;         // days an upgrade's saving counts at most
const PRIOR = 0.5;               // weight of the all-package average in a package's advisory rate
const PRICE_ROUNDS = 8;
const MOST_TARGETS = 4;          // versions of one shared package a plan considers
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
function packageModel(entry, advisories, spans, day) {
  const { ecosystem, versions } = entry;
  const newest = versions.length - 1;
  const steps = new Float64Array(versions.length + 1);
  const rows = advisories.map((advisory) => {
    // as for an exposure that opens today: it is not overdue within the week
    const fresh = exploitFactors(advisory, day).map((factor) => advisory.severity * factor);
    const row = { advisory, fresh, total: unitsOf(fresh), late: [], spans: spans.get(advisory.advisory_id) };
    row.fixAnnounced = covers(row.spans, newest) && advisory.ranges.some(
      ({ fixed }) => fixed !== null && compareVersions(ecosystem, fixed, versions[newest]) > 0);
    addSpans(steps, row.spans, row.total);
    return row;
  });
  const hits = new Map();
  const hitting = (at) => {        // the advisories that cover the release at position `at`
    if (!hits.has(at)) hits.set(at, rows.filter((row) => covers(row.spans, at)));
    return hits.get(at);
  };
  let newestOffered = newest;      // -1 when every release is yanked
  while (newestOffered >= 0 && entry.nextOffered[newestOffered] !== newestOffered) newestOffered -= 1;
  return { entry, steps, hitting, newest, newestOffered, jobs: [] };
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

/** What is known of one exposed package on one deployment: the best version to move to and
 *  `savings(rows)[t]`, the weight saved over the rest of the week when the upgrade that leaves
 *  the advisories `rows` is made in t days. Null when no newer release is offered. */
function jobOf(model, deployment, open, day) {
  const { entry, newest, hitting } = model;
  const from = positionOf(entry, deployment.packages.get(entry.key));
  if (from === undefined || entry.nextOffered[from + 1] > newest || !hitting(from).length) return null;

  // the shared picture, corrected for the exposures here that are or fall overdue this week
  const local = (rows) => rows.map((row) => rowFor(row, open.get(row.advisory.advisory_id), day));
  const shared = hitting(from);
  const before = local(shared);
  let steps = model.steps;
  for (let i = 0; i < before.length; i += 1) {
    if (before[i] === shared[i]) continue;
    if (steps === model.steps) steps = model.steps.slice();
    addSpans(steps, before[i].spans, before[i].total - shared[i].total);
  }

  let now = 0;
  let to = -1;
  let left = Infinity;
  for (let i = 0, covering = 0; i <= newest; i += 1) {
    covering += steps[i];
    if (i === from) now = covering;
    if (i > from && entry.nextOffered[i] === i && covering <= left) {        // on a tie, the newest
      left = covering;
      to = i;
    }
  }

  const savings = (rows) => {
    const after = local(rows);
    const daily = new Array(WEEK).fill(0);
    for (const row of before) for (let t = 0; t < WEEK; t += 1) daily[t] += row.fresh[t];
    for (const row of after) for (let t = 0; t < WEEK; t += 1) daily[t] -= row.fresh[t];
    const saved = sum(daily) / WEEK;
    const remaining = after.reduce((total, row) => total + row.total, 0) / UNITS / WEEK;
    const life = saved <= 0 ? 1
      : 1 / (1 / LONGEST_LIFE + model.pressure / saved + remaining / saved / WEEK);
    const result = new Array(WEEK).fill(0);
    let rest = 0;
    for (let t = WEEK - 1; t >= 0; t -= 1) {
      rest += daily[t] * deployment.criticality * life;
      result[t] = rest;
    }
    return result;
  };

  const later = savings(hitting(to));
  const today = later[0];
  const awaited = hitting(from).filter((row) => row.fixAnnounced);
  if (awaited.length) {
    const ready = Math.max(...awaited.map((row) =>
      Math.max(1, row.advisory.published_day + FIX_DELAY - day)));
    const complete = savings(hitting(newest).filter((row) => !row.fixAnnounced));
    for (let t = ready; t < WEEK; t += 1) later[t] = Math.max(later[t], complete[t]);
  }
  const todayAt = (at) => (at === to ? today : savings(hitting(at))[0]);
  return { deployment, model, from, to, gain: now - left, today, later, todayAt };
}

/** The best net saving of waiting for one of the days in `job.days` other than `except`. */
function alternative({ days, later, sharers }, prices, except) {
  let best = 0;
  for (let i = 0; i < days.length; i += 1) {
    const t = days[i];
    if (t === except) continue;
    const net = later[t] - prices[t] / sharers[t];
    if (net > best) best = net;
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

/** Prices of the coming days' slots at which no more bidders want a day than it has slots. A
 *  bidder is one job of a `plain` package, or all jobs of another package together. */
function slotPrices(jobs, slots) {
  const prices = new Array(WEEK).fill(0);
  const byDay = prices.map((_, t) => jobs.filter((job) => job.days.includes(t)));
  const bidders = new Map();       // a shared package's model, or a job -> its place in `bids`
  for (const job of jobs) {
    const bidder = job.model.entry.shared ? job.model : job;
    if (!bidders.has(bidder)) bidders.set(bidder, bidders.size);
    job.bidder = bidders.get(bidder);
  }
  const bids = new Float64Array(bidders.size);
  for (let round = 0; round < PRICE_ROUNDS; round += 1) {
    let settled = true;
    for (let t = WEEK - 1; t >= 0; t -= 1) {
      bids.fill(0);
      for (const job of byDay[t]) {
        const bid = (t ? job.later[t] : job.today) - alternative(job, prices, t);
        if (bid > 0) bids[job.bidder] += bid;
      }
      const wanted = bids.filter((bid) => bid > 0).sort();
      const price = wanted.length > slots[t] ? wanted[wanted.length - 1 - slots[t]] : 0;
      if (price !== prices[t]) settled = false;
      prices[t] = price;
    }
    if (settled) break;            // another round would change nothing
  }
  return prices;
}

/** The versions of a shared package worth a slot today: the favourites of its jobs. */
function targetsOf(jobs) {
  const votes = new Map();
  for (const job of jobs) votes.set(job.to, (votes.get(job.to) ?? 0) + Math.max(0, job.rank));
  return [...votes].sort((a, b) => b[1] - a[1] || b[0] - a[0]).slice(0, MOST_TARGETS).map(([at]) => at);
}

/** What a slot can buy today: `value()` is what it adds to the choices already made. */
function offersOf(jobs) {
  const offers = [];
  const shared = new Map();
  for (const job of jobs) {
    if (!job.model.entry.shared) {
      offers.push({ order: offers.length, value: () => job.rank, take: () => { job.choice = job.to; } });
    } else if (shared.has(job.model)) shared.get(job.model).push(job);
    else shared.set(job.model, [job]);
  }
  for (const members of shared.values()) {
    for (const at of targetsOf(members)) {
      const joining = members.filter((job) => job.from < at)
        .map((job) => ({ job, rank: job.todayAt(at) - job.waiting }));
      offers.push({
        order: offers.length,
        value: () => joining.reduce((total, { job, rank }) => total + Math.max(0, rank - job.chosen), 0),
        take: () => {
          for (const { job, rank } of joining) {
            if (rank > job.chosen) { job.choice = at; job.chosen = rank; }
          }
        },
      });
    }
  }
  return offers;
}

/** Takes the offers that add most until the slots or the gains run out. */
function takeBest(jobs, slots) {
  const offers = offersOf(jobs);
  for (const offer of offers) offer.worth = offer.value();
  let left = slots;
  offers.sort((a, b) => b.worth - a.worth || a.order - b.order);
  while (left > 0 && offers.length) {
    const offer = offers.shift();
    // choices made since may have lowered it; it goes back to its new place
    const worth = offer.value();
    if (worth <= 0) continue;
    if (worth < offer.worth) {
      offer.worth = worth;
      const place = offers.findIndex((other) => other.worth < worth);
      offers.splice(place < 0 ? offers.length : place, 0, offer);
      continue;
    }
    offer.take();
    left -= 1;
  }
}

/** Whether some allowed upgrade of the job's package closes an open exposure (rule 4). */
function closes(job, { exposures }, catalog) {
  const { entry, hitting } = job.model;
  const open = exposures.get(job.deployment.deployment_id);
  return hitting(job.from).some(({ advisory, spans }) =>
    open?.has(advisory.advisory_id) && oldestCloser(entry.nextOffered, job.from, spans) >= 0);
}

/** The slots in use: one per upgrade of a `plain` package, one per version of a shared package. */
class Paid {
  count = 0;
  targets = new Map();             // model of a shared package -> its paid positions

  add({ model }, at) {
    if (!model.entry.shared) this.count += 1;
    else if (!this.targets.has(model)) this.targets.set(model, new Set());
    if (!model.entry.shared || this.targets.get(model).has(at)) return;
    this.targets.get(model).add(at);
    this.count += 1;
  }

  of(model) { return [...(this.targets.get(model) ?? [])]; }
}

/** Gives every job without an upgrade a version that is already paid for when that saves anything
 *  today, else a free slot: rule 4 leaves none unused while an exposure can be closed. */
function joinOrFill(jobs, paid, slots) {
  for (const job of jobs) {
    if (job.choice >= 0) continue;
    let most = 0;
    for (const at of paid.of(job.model)) {
      const saving = at > job.from ? job.todayAt(at) : 0;
      if (saving > most) { most = saving; job.choice = at; }
    }
    if (job.choice >= 0 || paid.count >= slots) continue;
    job.choice = job.to;
    paid.add(job, job.to);
  }
}

/** Upgrades of packages that no advisory hits where they run, to a release none hits either: free
 *  ones along with a paid version, then one slot for each of the most useful, while slots last. */
function preventive({ day, deployments, ...input }, models, paid, slots) {
  const upgrades = [];
  const groups = new Map();        // what one more slot could buy -> { worth, upgrades }
  for (const deployment of deployments.values()) {
    if (!isOpen(input, deployment, day)) continue;
    for (const [key, running] of deployment.packages) {
      const model = models.get(key);
      const from = positionOf(model.entry, running);
      if (model.hitting(from).length) continue;
      const clean = (at) => at > from && !model.hitting(at).length;
      const joined = Math.max(-1, ...paid.of(model).filter(clean));
      if (joined >= 0) {
        upgrades.push(upgradeTo(model.entry, deployment.deployment_id, joined));
      } else if (clean(model.newestOffered)) {
        const upgrade = upgradeTo(model.entry, deployment.deployment_id, model.newestOffered);
        const buyer = model.entry.shared ? model : upgrade;
        if (!groups.has(buyer)) groups.set(buyer, { worth: 0, upgrades: [] });
        groups.get(buyer).worth += deployment.criticality * model.pressure;
        groups.get(buyer).upgrades.push(upgrade);
      }
    }
  }
  const useful = [...groups.values()].sort((a, b) => b.worth - a.worth);
  return [...upgrades, ...useful.slice(0, slots - paid.count).flatMap((group) => group.upgrades)];
}

export function planBest(input, catalog = buildCatalog(input)) {
  const { day, slots, deployments, advisories, exposures, plans } = input;
  if (slots === 0) return [];
  const published = new Map();
  for (const advisory of advisories.values()) {
    const key = packageKey(advisory.ecosystem, advisory.package);
    if (!published.has(key)) published.set(key, []);
    published.get(key).push(advisory);
  }
  const meanSeverity = sum([...advisories.values()].map((a) => a.severity)) / Math.max(1, advisories.size);
  let first = day;                 // rates count from the first advisory, not from day 0
  for (const advisory of advisories.values()) first = Math.min(first, advisory.published_day);
  const usual = advisories.size / Math.max(1, catalog.packages.size);

  const models = new Map();
  for (const [key, entry] of catalog.packages) {
    const known = published.get(key) ?? [];
    const model = packageModel(entry, known, catalog.spans, day);
    // severity a day this package's advisories are expected to add
    model.pressure = meanSeverity * (known.length + PRIOR * usual) / ((1 + PRIOR) * (day - first + 1));
    models.set(key, model);
  }

  const jobs = [];
  for (const deployment of deployments.values()) {
    const days = [];
    for (let t = 0; t < WEEK; t += 1) if (isOpen(input, deployment, day + t)) days.push(t);
    const open = exposures.get(deployment.deployment_id) ?? new Map();
    for (const key of deployment.packages.keys()) {
      const model = models.get(key);
      const job = model && jobOf(model, deployment, open, day);
      if (!job) continue;
      job.days = days;
      jobs.push(job);
      model.jobs.push(job);
    }
  }
  for (const model of models.values()) {
    const sharers = new Array(WEEK).fill(1);
    if (model.entry.shared) {
      sharers.fill(0);
      for (const job of model.jobs) for (const t of job.days) sharers[t] += 1;
    }
    for (const job of model.jobs) job.sharers = sharers;
  }

  const prices = slotPrices(jobs, expectedSlots(day, slots, plans));
  const ranked = jobs.filter((job) => job.days[0] === 0 && (job.gain > 0 || closes(job, input, catalog)));
  for (const job of ranked) {
    job.waiting = alternative(job, prices, 0);
    job.rank = job.today - job.waiting;
    job.choice = -1;
    job.chosen = 0;
  }
  ranked.sort((a, b) => b.rank - a.rank || b.today - a.today
    || byText(a.deployment.deployment_id, b.deployment.deployment_id)
    || byText(a.model.entry.key, b.model.entry.key));
  takeBest(ranked, slots);

  const paid = new Paid();
  for (const job of ranked) if (job.choice >= 0) paid.add(job, job.choice);
  joinOrFill(ranked, paid, slots);
  const upgrades = ranked.filter((job) => job.choice >= 0)
    .map((job) => upgradeTo(job.model.entry, job.deployment.deployment_id, job.choice));
  return [...upgrades, ...preventive(input, models, paid, slots)];
}
