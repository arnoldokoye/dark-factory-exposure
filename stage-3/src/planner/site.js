// One deployment while a plan is being made: where each of its packages stands, which upgrades rule
// 3 of spec section 1 allows on their own, and which sets of upgrades it allows only together.
//
// A requirement must hold when either of its packages is upgraded; one between two packages that
// stay may be broken already. So once a package is moved, every requirement that breaks forces
// its other package to move too, and a set is found by choosing a version for each forced one.
import { positionOf } from './catalog.js';

const MOST_STEPS = 80_000;       // of set search in one plan; the worst case is exponential

/** Whether requirements between `a` at position `v` and `b` at position `w` hold, both ways. */
function fits(a, v, b, w) {
  const wants = a.needs[v].get(b);
  if (wants && (w < wants[0] || w >= wants[1])) return false;
  const wanted = b.needs[w].get(a);
  return !wanted || (v >= wanted[0] && v < wanted[1]);
}

/** `next[i]` is the first position from `i` on that `keep` marks, or the number of releases. */
function nextOf(keep) {
  const next = new Int32Array(keep.length + 1).fill(keep.length);
  for (let i = keep.length - 1; i >= 0; i -= 1) next[i] = keep[i] ? i : next[i + 1];
  return next;
}

export class Site {
  constructor(catalog, deployment) {
    this.catalog = catalog;
    this.deployment = deployment;
    this.version = 0;              // rises with every move, so callers can keep what they learned
    this.packs = new Map();        // entry -> where the package stands
    for (const [key, running] of deployment.packages) {
      const entry = catalog.packages.get(key);
      this.packs.set(entry, { entry, from: positionOf(entry, running), at: 0, moved: false });
    }
    for (const pack of this.packs.values()) {
      pack.at = pack.from;
      pack.near = [...new Set([...pack.entry.deps, ...pack.entry.users])]
        .map((entry) => this.packs.get(entry)).filter(Boolean);
    }
  }

  move(pack, to) {
    pack.at = to;
    pack.moved = true;
    this.version += 1;
  }

  /** A requirement on or of a moved package that does not hold, in words, or null. */
  broken() {
    for (const pack of this.packs.values()) {
      if (!pack.moved) continue;
      const { entry, at } = pack;
      if (!this.complete(pack, at)) return `${entry.key} ${entry.versions[at]} requires a package that does not run`;
      const other = pack.near.find((near) => !fits(entry, at, near.entry, near.at));
      if (other) return `${entry.key} ${entry.versions[at]} does not go with ${other.entry.key} ${other.entry.versions[other.at]}`;
    }
    return null;
  }

  /** Whether no requirement ever touches `pack` here. */
  isAlone({ entry, near }) { return !near.length && !entry.deps.size && !entry.impossible.size; }

  /** Whether every package that the release at `to` requires runs here. */
  complete({ entry }, to) {
    if (entry.impossible.has(to)) return false;
    for (const dep of entry.needs[to].keys()) if (!this.packs.has(dep)) return false;
    return true;
  }

  /** The offered newer releases of `pack` that fit everything as it stands, as a `next` list. */
  singles(pack) {
    if (pack.singlesOf !== this.version) {
      pack.singlesOf = this.version;
      const { entry, near } = pack;
      const { nextOffered } = entry;
      if (this.isAlone(pack)) return pack.singles = nextOffered;
      const keep = new Uint8Array(entry.versions.length);
      for (let to = nextOffered[pack.from + 1]; to < keep.length; to = nextOffered[to + 1]) {
        if (this.complete(pack, to) && near.every((other) => fits(entry, to, other.entry, other.at))) keep[to] = 1;
      }
      pack.singles = nextOf(keep);
    }
    return pack.singles;
  }

  allows(pack, to) { return !pack.moved && to > pack.from && this.singles(pack)[to] === to; }

  /** The releases of `pack` that some set of upgrades may move to, as a `next` list. It may hold
   *  a few that no set can use, never the other way round. */
  candidates(pack) {
    if (this.candidatesOf !== this.version) {
      this.candidatesOf = this.version;
      this.narrow();
    }
    return pack.next;
  }

  /** Drops the releases whose requirements nothing here can meet, until no more fall away. */
  narrow() {
    const waiting = new Set();
    for (const pack of this.packs.values()) {
      const { entry } = pack;
      const { nextOffered } = entry;
      if (this.isAlone(pack)) {
        pack.next = nextOffered;
        continue;
      }
      pack.keep = new Uint8Array(entry.versions.length);
      if (!pack.moved) {
        for (let to = nextOffered[pack.from + 1]; to < pack.keep.length; to = nextOffered[to + 1]) {
          if (this.complete(pack, to)) pack.keep[to] = 1;
        }
      }
      pack.next = nextOf(pack.keep);
      waiting.add(pack);
    }
    for (const pack of waiting) {  // a pack added again while it waits is visited again
      waiting.delete(pack);
      if (!this.dropUnmet(pack)) continue;
      pack.next = nextOf(pack.keep);
      for (const other of pack.near) waiting.add(other);
    }
  }

  dropUnmet(pack) {
    const { entry, keep, next, near } = pack;
    const end = keep.length;
    if (next[0] === end) return false;
    const reachable = near.map((other) => {      // what each package that requires this one accepts
      if (!entry.users.has(other.entry)) return null;
      const steps = new Int32Array(end + 1);
      const accept = (at) => {
        const [from, to] = other.entry.needs[at].get(entry) ?? [0, end];
        steps[from] += 1;
        steps[to] -= 1;
      };
      accept(other.at);
      for (let at = other.next[0]; at < other.keep.length; at = other.next[at + 1]) accept(at);
      for (let i = 1; i <= end; i += 1) steps[i] += steps[i - 1];
      return steps;
    });
    let dropped = false;
    for (let to = next[0]; to < end; to = next[to + 1]) {
      const met = near.every((other, i) => {
        if (reachable[i] && reachable[i][to] === 0) return false;
        const wants = entry.needs[to].get(other.entry);
        return !wants || (other.at >= wants[0] && other.at < wants[1]) || other.next[wants[0]] < wants[1];
      });
      if (!met) { keep[to] = 0; dropped = true; }
    }
    return dropped;
  }

  /** For each candidate position of `pack` a text that two of them share when they fit exactly the
   *  same positions of every other package: a search needs to try only one of those. */
  kinds(pack) {
    if (pack.kindsOf === this.version) return pack.kinds;
    const next = this.candidates(pack);
    pack.kindsOf = this.version;
    pack.kinds = new Map();
    const { entry, near } = pack;
    const end = entry.versions.length;
    const bounds = new Set();      // where what the packages that require this one accept changes
    for (const other of near) {
      if (!entry.users.has(other.entry)) continue;
      const mark = (at) => { for (const bound of other.entry.needs[at].get(entry) ?? []) bounds.add(bound); };
      mark(other.at);
      for (let at = other.next[other.from + 1]; at < other.entry.versions.length; at = other.next[at + 1]) mark(at);
    }
    let passed = 0;
    let at = 0;
    for (let to = next[pack.from + 1]; to < end; to = next[to + 1]) {
      for (; at <= to; at += 1) if (bounds.has(at)) passed += 1;
      let kind = `${passed}`;
      for (const [dep, [from, until]] of entry.needs[to]) {
        const other = this.packs.get(dep);
        kind += ` ${dep.key} ${other.at >= from && other.at < until ? '=' : ''}${other.next[from]}-${other.next[until]}`;
      }
      pack.kinds.set(to, kind);
    }
    return pack.kinds;
  }

  /** Of `positions`, the cheapest of each kind, the oldest on a tie. */
  distinct(pack, positions, cost) {
    if (positions.length < 2) return positions;
    const kinds = this.kinds(pack);
    const kept = new Map();
    for (const to of positions) {
      const other = kept.get(kinds.get(to));
      if (other === undefined || cost(to) < cost(other)) kept.set(kinds.get(to), to);
    }
    return [...kept.values()].sort((a, b) => a - b);
  }

  /** The smallest set of upgrades that moves `pack` to a position `wanted` accepts and that may
   *  join the plan together, taking at most `budget` new slots: [[pack, position], ...] or null.
   *  Among sets of that size, the one with the fewest new slots, then with the oldest versions. */
  smallestSet(pack, wanted, budget, paid) {
    if (pack.moved) return null;
    const next = this.candidates(pack);
    const targets = [];
    for (let to = next[pack.from + 1]; to < pack.entry.versions.length; to = next[to + 1]) {
      if (wanted(to)) targets.push(to);
    }
    const roots = this.distinct(pack, targets, (at) => paid.cost(pack.entry, at));
    let best = null;
    let most = budget;             // new slots a set may still take
    let size = 1;
    let larger = Infinity;         // the least size of the sets passed over as too large
    const search = (chosen, cost) => {
      if (cost > most || (this.catalog.steps += 1) > MOST_STEPS) return;
      const forced = this.forced(chosen);
      if (!forced) return;
      if (chosen.size + forced.size > size) {
        larger = Math.min(larger, chosen.size + forced.size);
        return;
      }
      let sure = cost;             // what the forced packages cost at the least
      for (const other of forced) if (!paid.targets.has(other.entry)) sure += 1;
      if (sure > most) return;
      if (!forced.size) {
        best = [...chosen];
        most = cost - 1;           // from here on, only a cheaper one counts
        return;
      }
      let fewest = null;
      let choices = null;
      for (const other of forced) {
        const open = this.choices(other, chosen, forced, size - chosen.size - forced.size);
        if (this.passedOver) larger = Math.min(larger, size + 1);
        if (!open.length) return;
        if (!choices || open.length < choices.length) { fewest = other; choices = open; }
      }
      for (const to of this.distinct(fewest, choices, (at) => paid.cost(fewest.entry, at))) {
        chosen.set(fewest, to);
        search(chosen, cost + paid.cost(fewest.entry, to));
        chosen.delete(fewest);
      }
    };
    while (roots.length && size <= this.packs.size) {
      larger = Infinity;
      for (const to of roots) search(new Map([[pack, to]]), paid.cost(pack.entry, to));
      if (best || larger === Infinity) break;
      size = larger;
    }
    return best;
  }

  /** The set of upgrades that moves `pack` to `to` with the largest sum of `gain(pack, position)`,
   *  as far as `most` steps of search find it: [[pack, position], ...] or null. */
  richestSet(pack, to, gain, most) {
    if (this.candidates(pack)[to] !== to) return null;
    let best = null;
    let record = -Infinity;
    let steps = 0;
    const search = (chosen, total) => {
      if ((steps += 1) > most) return;
      const forced = this.forced(chosen);
      if (!forced) return;
      if (!forced.size) {
        if (total > record) { record = total; best = [...chosen]; }
        return;
      }
      let fewest = null;
      let choices = null;
      let hope = total;            // no set from here on gains more
      for (const other of forced) {
        const open = this.choices(other, chosen, forced, Infinity);
        if (!open.length) return;
        hope += open.reduce((top, at) => Math.max(top, gain(other, at)), -Infinity);
        if (!choices || open.length < choices.length) { fewest = other; choices = open; }
      }
      if (hope <= record && best) return;
      const ordered = this.distinct(fewest, choices.reverse(), (at) => -gain(fewest, at))
        .sort((a, b) => gain(fewest, b) - gain(fewest, a) || b - a);
      for (const at of ordered) {
        chosen.set(fewest, at);
        search(chosen, total + gain(fewest, at));
        chosen.delete(fewest);
      }
    };
    search(new Map([[pack, to]]), gain(pack, to));
    return best;
  }

  /** The packages that must move as well once those in `chosen` do, or null when one cannot. */
  forced(chosen) {
    const forced = new Set();
    for (const [pack, to] of chosen) {
      for (const other of pack.near) {
        if (chosen.has(other) || fits(pack.entry, to, other.entry, other.at)) continue;
        if (other.moved) return null;
        forced.add(other);
      }
    }
    return forced;
  }

  /** The positions `pack` may move to next to those in `chosen`, oldest first, that force at most
   *  `spare` packages to move besides those in `forced`; `passedOver` tells whether others force more. */
  choices(pack, chosen, forced, spare) {
    const next = this.candidates(pack);
    const open = [];
    this.passedOver = false;
    for (let to = next[pack.from + 1]; to < pack.entry.versions.length; to = next[to + 1]) {
      let left = spare;
      for (const other of pack.near) {
        const at = chosen.get(other);
        if (fits(pack.entry, to, other.entry, at ?? other.at)) continue;
        if (at !== undefined || other.moved) { left = null; break; }
        if (!forced.has(other)) left -= 1;
      }
      if (left === null) continue;
      if (left >= 0) open.push(to);
      else this.passedOver = true;
    }
    return open;
  }
}

export const ranOut = (catalog) => catalog.steps > MOST_STEPS;
