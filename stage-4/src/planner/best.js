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
//  5. Sets. Requirements may let an upgrade go only together with others of its deployment. What is
//     ranked is then the whole set, by its value for each slot not paid yet; all deployments whose
//     sets need the same shared slots gain from them together.
//  6. Doubt. An upgrade planned before may be done and not reported yet, and a team may fail to
//     carry one out. Values shrink by both chances (follow.js). Accepted risk weighs nothing
//     while it is accepted.
//
// What a slot already pays for is then used in full: every deployment that gains anything joins it,
// and so does one that is merely behind, since advisories mostly hit old releases. Slots nothing
// needs go to such preventive upgrades too.
//
// The slots of coming days are not known; the model takes those of the latest plan on the same day
// of the week, or else the average seen so far. Work is bounded by counts, never by a clock, so a
// plan is reproducible.
import { compareVersions, packageKey } from '../versions.js';
import { Paid, buildCatalog, covers, oldestCloser, positionOf, upgradeTo } from './catalog.js';
import { EXPLOITED_FACTOR, OVERDUE_FACTOR, byText, isAccepted, isOpen } from './common.js';
import { followUp } from './follow.js';
import { INCONCLUSIVE, Site, WORK, allowWork } from './site.js';

const WEEK = 7;                  // lookahead: every deployment has a window within a week
const EXPLOIT_DELAY = 10;        // days; scale of the delay from publication to first exploit
const FIX_DELAY = 2;             // days from an advisory to the release of its announced fix
const LONGEST_LIFE = 40;         // days an upgrade's saving counts at most
const RENEWAL = 0.5;             // new advisories arrive one by one, so on average half their weight counts
const PATIENCE = 0.7;            // how far a later slot counts: what is known of it is only an estimate
const PRIOR = 0.5;               // weight of the all-package average in a package's advisory rate
const PRICE_ROUNDS = 8;
const MOST_TARGETS = 2;          // versions of one shared package offered to every deployment
const MOST_SEARCH = 200;         // steps to find what has to move along with one upgrade
const MOST_EFFORT = 300_000;     // of that in one plan, in packages looked at; quarters need some 5,000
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

/** `row` for an exposure that is accepted, or is or falls overdue this week, else `row` itself. The
 *  variants, by the days on which either ends or starts, are shared by all deployments. */
function rowFor(row, exposure, day) {
  if (!exposure) return row;
  const start = Math.min(WEEK, Math.max(0, exposure.fix_by + 1 - day));
  const quiet = isAccepted(exposure, day) ? Math.min(WEEK, exposure.accepted_until + 1 - day) : 0;
  if (start === WEEK && quiet === 0) return row;
  const variant = quiet * (WEEK + 1) + start;
  if (!row.late[variant]) {
    const days = row.fresh.map((weight, ahead) => (
      ahead < quiet ? 0 : ahead >= start ? weight * OVERDUE_FACTOR : weight));
    row.late[variant] = { ...row, fresh: days, total: unitsOf(days) };
  }
  return row.late[variant];
}

/** What is known of one package on one deployment. `savings(rows)[t]` is the weight saved over the
 *  rest of the week when the upgrade that leaves the advisories `rows` is made in t days, and
 *  `to` the version that leaves least. `hit` tells whether an advisory covers what runs. */
function jobOf(model, deployment, open, day, needed) {
  const { entry, newest, hitting } = model;
  const from = positionOf(entry, deployment.packages.get(entry.key));
  if (entry.nextOffered[from + 1] > newest) return null;

  // the shared picture, corrected for the exposures here that are or fall overdue this week
  const local = (rows) => rows.map((row) => rowFor(row, open.get(row.advisory.advisory_id), day));
  const shared = hitting(from);
  const before = local(shared);
  const savings = (rows) => {
    const after = local(rows);
    const daily = new Array(WEEK).fill(0);
    for (const row of before) for (let t = 0; t < WEEK; t += 1) daily[t] += row.fresh[t];
    for (const row of after) for (let t = 0; t < WEEK; t += 1) daily[t] -= row.fresh[t];
    const saved = sum(daily) / WEEK;
    const remaining = after.reduce((total, row) => total + row.total, 0) / UNITS / WEEK;
    const life = saved <= 0 ? 1
      : 1 / (1 / LONGEST_LIFE + RENEWAL * model.pressure / saved + remaining / saved / WEEK);
    const result = new Array(WEEK).fill(0);
    let rest = 0;
    for (let t = WEEK - 1; t >= 0; t -= 1) {
      rest += daily[t] * deployment.criticality * life * needed;
      result[t] = rest;
    }
    return result;
  };
  const known = new Map();
  const todayAt = (at) => {
    if (!known.has(at)) known.set(at, savings(hitting(at))[0]);
    return known.get(at);
  };
  const job = { deployment, model, from, to: -1, today: 0, later: [], waiting: 0, todayAt, hit: before.length > 0 };
  if (!job.hit) return job;

  let steps = model.steps;
  for (let i = 0; i < before.length; i += 1) {
    if (before[i] === shared[i]) continue;
    if (steps === model.steps) steps = model.steps.slice();
    addSpans(steps, before[i].spans, before[i].total - shared[i].total);
  }
  /** The position that leaves least among those `next` lists, or -1; on a tie, the newest. */
  job.bestOf = (next) => {
    let to = -1;
    let left = Infinity;
    for (let i = 0, covering = 0; i <= newest; i += 1) {
      covering += steps[i];
      if (i > from && next[i] === i && covering <= left) {
        left = covering;
        to = i;
      }
    }
    return to;
  };
  job.to = job.bestOf(entry.nextOffered);
  job.later = savings(hitting(job.to));
  job.today = job.later[0];
  known.set(job.to, job.today);
  const awaited = hitting(from).filter((row) => row.fixAnnounced);
  if (awaited.length) {
    const ready = Math.max(...awaited.map((row) =>
      Math.max(1, row.advisory.published_day + FIX_DELAY - day)));
    const complete = savings(hitting(newest).filter((row) => !row.fixAnnounced));
    for (let t = ready; t < WEEK; t += 1) job.later[t] = Math.max(job.later[t], complete[t]);
  }
  return job;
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

/** The choices of one day's plan while they are made. */
class Draft {
  constructor(slots) {
    this.slots = slots;
    this.paid = new Paid();
    this.upgrades = [];
  }

  get left() { return this.slots - this.paid.count; }

  take({ site, moves }) {
    for (const [pack, to] of moves) {
      site.move(pack, to);
      this.paid.add(pack.entry, to);
      this.upgrades.push(upgradeTo(pack.entry, site.deployment.deployment_id, to));
    }
  }
}

/** What moving `pack` to `at` today adds over leaving it for later. */
const gainOf = ({ job }, at) => (job ? job.carried * (job.todayAt(at) - PATIENCE * job.waiting) : 0);

/** Slot names of a bundle: what it needs paid. */
const slotsOf = ({ site, moves }) => moves.map(([{ entry }, at]) =>
  (entry.shared ? `${entry.key} ${at}` : `${entry.key} ${site.deployment.deployment_id}`));

/** The sets of upgrades of one deployment worth offering: for each exposed package its best version
 *  and the versions many others go to, with whatever has to move along. */
function bundlesOf(site, draft, { price, popular, work }) {
  const bundles = [];
  const gain = (pack, at) => gainOf(pack, at)
    - price * draft.paid.cost(pack.entry, at) / (pack.entry.shared ? pack.entry.sharers : 1);
  for (const pack of site.packs.values()) {
    if (pack.moved || !pack.job?.hit) continue;
    const next = site.candidates(pack);
    const targets = new Set();
    const top = next === pack.entry.nextOffered ? pack.job.to : pack.job.bestOf(next);
    if (top < 0) continue;
    targets.add(top);
    for (const at of [...draft.paid.of(pack.entry), ...(popular.get(pack.entry) ?? [])]) {
      if (at > pack.from && next[at] === at) targets.add(at);
    }
    for (const to of targets) {
      let moves = [[pack, to]];
      if (!pack.alone && !site.allows(pack, to)) {
        moves = site.richestSet(pack, to, gain, draft.left, draft.paid, work);
        if (!moves) continue;
      }
      const value = sum(moves.map(([moved, at]) => gainOf(moved, at)));
      if (value > 0) bundles.push({ site, moves, value, version: site.version });
    }
  }
  for (const bundle of bundles) bundle.slots = slotsOf(bundle);
  return bundles;
}

/** Offers are sets of slots; all deployments with a bundle that fits in one gain from it together.
 *  Takes the offer that adds most for each slot still to pay, until slots or gains run out. */
function takeBest(sites, draft, options) {
  const paid = new Set();          // names of the slots in use
  const offers = new Map();        // names of its slots -> the offer
  const using = new Map();         // slot name -> the bundles that need it
  const offering = new Map();      // slot name -> the offers it is part of
  const bySite = new Map();
  const list = (site) => {
    bySite.set(site, bundlesOf(site, draft, options));
    for (const bundle of bySite.get(site)) {
      for (const slot of bundle.slots) {
        if (!using.has(slot)) using.set(slot, new Set());
        using.get(slot).add(bundle);
      }
      const name = [...bundle.slots].sort().join('|');
      if (!offers.has(name)) {
        const offer = { slots: bundle.slots };
        offers.set(name, offer);
        for (const slot of offer.slots) {
          if (!offering.has(slot)) offering.set(slot, new Set());
          offering.get(slot).add(offer);
        }
      }
      offers.get(name).stale = true;
    }
  };
  const touch = (slot) => { for (const offer of offering.get(slot)) offer.stale = true; };
  const drop = (site) => {
    for (const bundle of bySite.get(site)) for (const slot of bundle.slots) {
      using.get(slot).delete(bundle);
      touch(slot);
    }
  };
  for (const site of sites) list(site);

  /** The best bundle of each deployment that `offer` would pay for in full. */
  const members = (offer) => {
    const best = new Map();
    for (const slot of offer.slots) for (const bundle of using.get(slot)) {
      if (!bundle.slots.every((name) => paid.has(name) || offer.slots.includes(name))) continue;
      if (!(best.get(bundle.site)?.value >= bundle.value)) best.set(bundle.site, bundle);
    }
    return best;
  };
  for (;;) {
    let winner = null;
    for (const [name, offer] of offers) {
      if (offer.stale) {
        offer.stale = false;
        offer.cost = offer.slots.filter((slot) => !paid.has(slot)).length;
        offer.worth = sum([...members(offer).values()].map((bundle) => bundle.value));
        if (offer.worth <= 0) {
          offers.delete(name);
          for (const slot of offer.slots) offering.get(slot).delete(offer);
          continue;
        }
      }
      if (offer.cost > draft.left) continue;
      const rate = offer.cost ? offer.worth / offer.cost : Infinity;
      if (!winner || rate > winner.rate) winner = Object.assign(offer, { rate });
    }
    if (!winner) return;
    const taken = [...members(winner).values()];
    for (const slot of winner.slots) {
      paid.add(slot);
      touch(slot);
    }
    for (const bundle of taken) {
      draft.take(bundle);
      drop(bundle.site);
    }
    for (const bundle of taken) list(bundle.site);
  }
}

/** Uses free slots while an exposure can still be closed, as rule 4 asks: the sites come in order
 *  of what is at stake there. */
function fill(sites, draft) {
  for (const site of sites) {
    for (const pack of [...site.packs.values()].filter((each) => each.job?.hit)
      .sort((a, b) => b.job.today - a.job.today)) {
      if (draft.left <= 0) return;
      if (pack.moved) continue;
      const open = pack.job.closing;
      if (!open.some((spans) => oldestCloser(site.candidates(pack), pack.from, spans) >= 0)) continue;
      const closes = (at) => open.some((spans) => !covers(spans, at));
      const moves = site.smallestSet(pack, closes, draft.left, draft.paid, true);
      if (moves && moves !== INCONCLUSIVE) draft.take({ site, moves });
    }
  }
}

/** Upgrades of packages that no advisory hits where they run, to a release none hits either: free
 *  ones along with a paid version, then one slot for each of the most useful, while slots last. */
function preventive(sites, draft) {
  const groups = new Map();        // what one more slot could buy -> { worth, upgrades }
  for (const site of sites) {
    for (const pack of site.packs.values()) {
      if (pack.moved || !pack.job || pack.job.hit) continue;
      const { model } = pack.job;
      const clean = (at) => site.allows(pack, at) && !model.hitting(at).length;
      const joined = Math.max(-1, ...draft.paid.of(pack.entry).filter(clean));
      if (joined >= 0) {
        draft.take({ site, moves: [[pack, joined]] });
      } else if (clean(model.newestOffered)) {
        const buyer = pack.entry.shared ? model : pack;
        if (!groups.has(buyer)) groups.set(buyer, { worth: 0, wanted: [] });
        groups.get(buyer).worth += site.deployment.criticality * model.pressure;
        groups.get(buyer).wanted.push([site, pack, model.newestOffered]);
      }
    }
  }
  for (const { wanted } of [...groups.values()].sort((a, b) => b.worth - a.worth)) {
    for (const [site, pack, to] of wanted) {
      if (draft.left < draft.paid.cost(pack.entry, to) || !site.allows(pack, to)) continue;
      draft.take({ site, moves: [[pack, to]] });
    }
  }
}

export function planBest(input, catalog = buildCatalog(input)) {
  const { day, slots, deployments, advisories, exposures, plans } = input;
  if (slots === 0) return [];
  allowWork(catalog, WORK.choose);
  catalog.looked = 0;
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

  const follow = followUp(input);
  const jobs = [];                 // of exposed packages
  const sites = [];                // the deployments a plan may upgrade today
  for (const deployment of deployments.values()) {
    const days = [];
    for (let t = 0; t < WEEK; t += 1) if (isOpen(input, deployment, day + t)) days.push(t);
    const open = exposures.get(deployment.deployment_id) ?? new Map();
    const site = days[0] === 0 ? new Site(catalog, deployment) : null;
    if (site) {
      sites.push(site);
      catalog.sites.set(deployment.deployment_id, site);
    }
    for (const key of deployment.packages.keys()) {
      const model = models.get(key);
      if (!site && !model.hitting(positionOf(model.entry, deployment.packages.get(key))).length) continue;
      const job = jobOf(model, deployment, open, day, follow.needed(deployment, key));
      if (!job) continue;
      job.carried = follow.carried(deployment, key);
      if (site) site.packs.get(model.entry).job = job;
      if (!job.hit) continue;
      job.days = days;
      jobs.push(job);
      model.jobs.push(job);
    }
    if (!site) continue;
    for (const pack of site.packs.values()) if (pack.job) pack.job.closing = [];
    for (const [advisoryId, exposure] of open) {
      if (isAccepted(exposure, day)) continue;
      const { ecosystem, package: name } = advisories.get(advisoryId);
      site.packs.get(catalog.packages.get(packageKey(ecosystem, name))).job?.closing.push(catalog.spans.get(advisoryId));
    }
  }
  for (const model of models.values()) {
    const sharers = new Array(WEEK).fill(1);
    if (model.entry.shared) {
      sharers.fill(0);
      for (const job of model.jobs) for (const t of job.days) sharers[t] += 1;
    }
    for (const job of model.jobs) job.sharers = sharers;
    model.entry.sharers = Math.max(1, sharers[0]);
  }

  const prices = slotPrices(jobs, expectedSlots(day, slots, plans));
  const popular = new Map();       // entry of a shared package -> the versions most jobs favour
  for (const job of jobs) {
    if (job.days[0] !== 0) continue;
    job.waiting = alternative(job, prices, 0);
    if (!job.model.entry.shared) continue;
    if (!popular.has(job.model.entry)) popular.set(job.model.entry, new Map());
    const votes = popular.get(job.model.entry);
    votes.set(job.to, (votes.get(job.to) ?? 0) + Math.max(0, job.today - job.waiting));
  }
  for (const [entry, votes] of popular) {
    popular.set(entry, [...votes].sort((a, b) => b[1] - a[1] || b[0] - a[0]).slice(0, MOST_TARGETS).map(([at]) => at));
  }
  const stake = (site) => sum([...site.packs.values()].map(({ job }) => (job?.hit ? Math.max(0, job.today) : 0)));
  const order = new Map(sites.map((site) => [site, stake(site)]));
  sites.sort((a, b) => order.get(b) - order.get(a)
    || byText(a.deployment.deployment_id, b.deployment.deployment_id));

  const draft = new Draft(slots);
  takeBest(sites, draft, { price: prices[0], popular, work: { most: MOST_SEARCH, effort: MOST_EFFORT } });
  allowWork(catalog, WORK.fill);   // what the choice used up is not taken from rule 4
  fill(sites, draft);
  preventive(sites, draft);
  return draft.upgrades;
}
