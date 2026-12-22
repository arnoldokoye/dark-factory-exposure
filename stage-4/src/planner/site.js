// One deployment while a plan is being made: where each of its packages stands, which upgrades rule
// 3 of spec section 1 allows on their own, and which sets of upgrades it allows only together.
//
// A requirement must hold when either of its packages is upgraded; one between two packages that
// stay may be broken already. So once a package is moved, every requirement that breaks forces
// its other package to move too, and a set is found by choosing a version for each forced one.
//
// Positions are kept as sets of bits. For two packages with requirements between them, `pairRows`
// holds for each position of the one the positions of the other it goes with; all deployments share it.
import { positionOf } from './catalog.js';

// Whether a set exists is a constraint problem whose worst cases are exponential, so each search and
// all searches of one phase may only do so much work, counted in words of the tables below.
const MOST_IN_ONE = 2_000_000;
const FREE_WHEN_FOUND = 100_000;   // of a search that finds a set: there are only so many to find

/** What the phases of a plan may do. The check knows again what `fill` proved impossible on a
 *  deployment left as it was, so `fill` has the most. */
export const WORK = { choose: 4_000_000, fill: 4_000_000, check: 2_000_000, spare: 1_000_000 };

/** What `smallestSet` answers when it stopped before it found a set or proved there is none. */
export const INCONCLUSIVE = Symbol('inconclusive');

/** Starts a phase of planning whose searches may do `most` work together. */
export function allowWork(catalog, most) {
  catalog.effort = 0;
  catalog.most = most;
  catalog.inconclusive = false;
}

const has = (bits, at) => (bits[at >> 5] >>> (at & 31)) & 1;

/** Whether position `v` of the package `rows` starts from goes with `w` of the other one. */
const goes = ({ bits, width }, v, w) => (bits[v * width + (w >> 5)] >>> (w & 31)) & 1;

/** Whether `open` and the position `at` are all in `allowed`. */
function covers(allowed, open, at) {
  for (let j = 0; j < open.length; j += 1) if ((open[j] & ~allowed[j]) !== 0) return false;
  return has(allowed, at) === 1;
}

/** The positions of a related package `other` that go with one of the positions `cur` of `pack`, or
 *  with `pack` staying where it is unless it is forced to move; null when that is all of `open`
 *  and the place where `other` stands. The result is good until the next call. */
function allowedBy(catalog, { at, forced }, cur, { bits, width }, other, open) {
  const allowed = scratch.length === width ? scratch : (scratch = new Int32Array(width));
  for (let j = 0; j < width; j += 1) allowed[j] = forced ? 0 : bits[at * width + j];
  catalog.effort += width + 4;
  if (!forced && covers(allowed, open, other.at)) return null;
  for (let i = 0; i < cur.length; i += 1) {
    for (let word = cur[i]; word !== 0; word &= word - 1) {
      const row = (i * 32 + 31 - Math.clz32(word & -word)) * width;
      let added = 0;
      catalog.effort += width;
      for (let j = 0; j < width; j += 1) {
        added |= bits[row + j] & ~allowed[j];
        allowed[j] |= bits[row + j];
      }
      if (added !== 0 && covers(allowed, open, other.at)) return null;
    }
  }
  return allowed;
}

let scratch = new Int32Array(1);

/** The positions in `bits`, oldest first. */
function listOf(bits) {
  const list = [];
  for (let i = 0; i < bits.length; i += 1) {
    for (let word = bits[i]; word !== 0; word &= word - 1) list.push(i * 32 + 31 - Math.clz32(word & -word));
  }
  return list;
}

/** `next[i]` is the first position from `i` on that is in `bits`, or `count`. */
function nextOf(bits, count) {
  const next = new Int32Array(count + 1).fill(count);
  for (let i = count - 1; i >= 0; i -= 1) next[i] = has(bits, i) ? i : next[i + 1];
  return next;
}

/** Row `v` holds the positions of `b` that go with `a` at position `v`, requirements of both. */
function pairRows(catalog, a, b) {
  if (!catalog.pairs.has(a)) catalog.pairs.set(a, new Map());
  const known = catalog.pairs.get(a);
  if (!known.has(b)) {
    const width = (b.versions.length + 31) >> 5;
    const wanted = b.users.has(a) ? a.needs.map((needs) => needs.get(b)) : [];
    const wants = a.users.has(b) ? b.needs.map((needs) => needs.get(a)) : [];
    const bits = new Int32Array(width * a.versions.length);
    for (let v = 0; v < a.versions.length; v += 1) {
      const [from, to] = wanted[v] ?? [0, b.versions.length];
      for (let w = from; w < to; w += 1) {
        const back = wants[w];
        if (!back || (v >= back[0] && v < back[1])) bits[v * width + (w >> 5)] |= 1 << (w & 31);
      }
    }
    known.set(b, { bits, width });
  }
  return known.get(b);
}

/** Whether every package that the release at `at` requires is in `packs`. */
function isComplete(packs, entry, at) {
  if (entry.impossible.has(at)) return false;
  for (const dep of entry.needs[at].keys()) if (!packs.has(dep)) return false;
  return true;
}

export class Site {
  constructor(catalog, deployment) {
    this.catalog = catalog;
    this.deployment = deployment;
    this.version = 0;              // rises with every move, so callers can keep what they learned
    this.packs = new Map();        // entry -> where the package stands
    for (const [key, running] of deployment.packages) {
      const entry = catalog.packages.get(key);
      const from = positionOf(entry, running);
      this.packs.set(entry, {
        entry, from, at: from, moved: false, near: [], pick: -1, forced: false, bits: null, cur: null,
        changed: 0, singlesOf: -1, nextOf: -1, kindsOf: -1,
      });
    }
    for (const pack of this.packs.values()) {
      const { entry } = pack;
      for (const other of new Set([...entry.deps, ...entry.users])) {
        const near = this.packs.get(other);
        if (near) pack.near.push({ pack: near, rows: pairRows(catalog, entry, other), back: pairRows(catalog, other, entry) });
      }
      pack.alone = !pack.near.length && !entry.deps.size && !entry.impossible.size;
    }
    this.narrowed = false;
    this.pending = [];             // packages moved since the candidates were last narrowed
  }

  move(pack, to) {
    pack.at = to;
    pack.moved = true;
    this.version += 1;
    for (const { pack: other } of pack.near) other.singlesOf = -1;
    if (!this.narrowed || pack.alone) return;
    pack.bits = new Int32Array(pack.bits.length);
    pack.changed += 1;
    pack.count = 0;
    this.pending.push(pack);
  }

  /** A requirement on or of a moved package that does not hold, in words, or null. */
  broken() {
    for (const { entry, at, moved, near } of this.packs.values()) {
      if (!moved) continue;
      const name = `${entry.key} ${entry.versions[at]}`;
      if (!isComplete(this.packs, entry, at)) return `${name} requires a package that does not run`;
      const other = near.find(({ pack, rows }) => !goes(rows, at, pack.at))?.pack;
      if (other) return `${name} does not go with ${other.entry.key} ${other.entry.versions[other.at]}`;
    }
    return null;
  }

  /** The offered newer releases whose requirements all name packages that run here. */
  offered({ entry, from }) {
    const bits = new Int32Array((entry.versions.length + 31) >> 5);
    for (let to = entry.nextOffered[from + 1]; to < entry.versions.length; to = entry.nextOffered[to + 1]) {
      if (isComplete(this.packs, entry, to)) bits[to >> 5] |= 1 << (to & 31);
    }
    return bits;
  }

  /** The releases of `pack` that fit everything as it stands, as a list like `nextOffered`. */
  singles(pack) {
    if (pack.alone) return pack.entry.nextOffered;
    if (pack.singlesOf < 0) {
      pack.singlesOf = 0;
      pack.whole ??= this.offered(pack);
      const bits = pack.whole.slice();
      for (const { pack: other, back } of pack.near) {
        const row = other.at * back.width;
        for (let i = 0; i < bits.length; i += 1) bits[i] &= back.bits[row + i];
      }
      pack.singles = nextOf(bits, pack.entry.versions.length);
    }
    return pack.singles;
  }

  allows(pack, to) { return !pack.moved && to > pack.from && this.singles(pack)[to] === to; }

  /** The releases of `pack` that some set of upgrades may move to, as a list like `nextOffered`.
   *  It may hold a few that no set can use, never the other way round. */
  candidates(pack) {
    if (pack.alone) return pack.entry.nextOffered;
    this.prepare();
    if (pack.nextOf !== pack.changed) {
      pack.nextOf = pack.changed;
      pack.next = nextOf(pack.bits, pack.entry.versions.length);
    }
    return pack.next;
  }

  /** Brings the candidates of every package up to date. That takes a search's kind of steps but a
   *  bounded number of them, so it is not taken from what searches may do. */
  prepare() {
    if (this.narrowed && !this.pending.length) return;
    const before = this.catalog.effort;
    this.bringUpToDate();
    this.catalog.effort = before;
  }

  bringUpToDate() {
    if (this.pending.length) this.narrow(this.pending.splice(0));
    if (this.narrowed) return;
    this.narrowed = true;
    const related = [...this.packs.values()].filter((pack) => !pack.alone);
    for (const pack of related) {
      pack.whole ??= this.offered(pack);
      pack.bits = pack.moved ? new Int32Array(pack.whole.length) : pack.whole.slice();
    }
    this.narrow(related);
  }

  /** Drops the releases that go with no position left to a related package, starting around the
   *  packages in `changed`, until no more fall away. */
  narrow(changed) {
    const waiting = new Set(changed);
    for (const pack of waiting) {  // a pack added again after its turn gets another
      waiting.delete(pack);
      for (const { pack: other, rows } of pack.near) {
        if (other.moved) continue;
        const allowed = allowedBy(this.catalog, pack, pack.bits, rows, other, other.bits);
        if (!allowed) continue;
        let dropped = 0;
        for (let i = 0; i < allowed.length; i += 1) {
          dropped |= other.bits[i] & ~allowed[i];
          other.bits[i] &= allowed[i];
        }
        if (dropped === 0) continue;
        other.changed += 1;
        other.count = undefined;
        waiting.add(other);
      }
    }
  }

  /** Of the positions `list` of `pack`, only the one with the least `cost` among those that go with
   *  exactly the same positions of every related package: a search needs no other. */
  distinct(pack, list, cost) {
    if (list.length < 2) return list;
    if (pack.kindsOf !== this.version) {
      pack.kindsOf = this.version;
      pack.kinds = new Map();
    }
    const kept = new Map();
    this.catalog.effort += 8 * list.length;
    for (const at of list) {
      let kind = pack.kinds.get(at);
      if (kind === undefined) {
        kind = '';
        this.catalog.effort += 16 * pack.near.length * (1 + (pack.bits.length >> 1));
        for (const { pack: other, rows } of pack.near) {
          for (let i = 0; i < other.bits.length; i += 1) {
            const own = other.at >> 5 === i ? 1 << (other.at & 31) : 0;
            kind += `${rows.bits[at * rows.width + i] & (other.bits[i] | own)},`;
          }
        }
        pack.kinds.set(at, kind);
      }
      const other = kept.get(kind);
      if (other === undefined || cost(at) < cost(other)) kept.set(kind, at);
    }
    return [...kept.values()];
  }

  /** Puts `pack` at `to` in the set being tried and follows what that rules out or forces
   *  elsewhere; false when it cannot work. `undo` takes back the latest one, also after a false. */
  pick(pack, to) {
    const trail = { pack, others: [] };
    this.trails.push(trail);
    const only = new Int32Array(pack.cur.length);
    only[to >> 5] = 1 << (to & 31);
    this.change(trail, pack, only, true);
    this.forced.delete(pack);
    pack.pick = to;
    const waiting = new Set([pack]);
    for (const next of waiting) {  // a pack added again after its turn gets another
      waiting.delete(next);
      this.catalog.looked += next.near.length;
      for (const { pack: other, rows } of next.near) {
        const allowed = allowedBy(this.catalog, next, next.cur, rows, other, other.cur);
        if (!allowed) continue;
        const stays = !next.forced || has(allowed, other.at);
        if (other.moved) {
          if (!stays) return false;
          continue;
        }
        let any = 0;
        let dropped = 0;
        for (let i = 0; i < allowed.length; i += 1) {
          any |= other.cur[i] & allowed[i];
          dropped |= other.cur[i] & ~allowed[i];
        }
        if (any === 0 && (other.forced || !stays)) return false;
        if (dropped === 0 && (other.forced || stays)) continue;
        this.change(trail, other, other.cur.map((word, i) => word & allowed[i]), other.forced || !stays);
        waiting.add(other);
      }
    }
    return true;
  }

  change(trail, pack, cur, forced) {
    trail.others.push(pack, pack.cur, pack.forced);
    if (forced && !pack.forced) this.forced.add(pack);
    pack.cur = cur;
    pack.forced = forced;
  }

  undo() {
    const { pack, others } = this.trails.pop();
    pack.pick = -1;
    for (let i = others.length - 3; i >= 0; i -= 3) {
      const other = others[i];
      other.cur = others[i + 1];
      other.forced = others[i + 2];
      if (other.forced && other.pick < 0) this.forced.add(other);
      else this.forced.delete(other);
    }
  }

  /** Sets up a search and gives the positions of `pack` it may start from. */
  begin(pack) {
    this.prepare();
    this.forced = new Set();       // packages that must still get a position
    this.trails = [];
    for (const each of this.packs.values()) {
      each.cur = each.bits;
      each.forced = false;
    }
    return pack.bits;
  }

  /** The set that gives every forced package its newest position left, when that fits, or null. */
  completion(cost, most, paid) {
    const rest = new Map();
    let total = cost;
    for (const pack of this.forced) {
      const to = listOf(pack.cur).at(-1);
      rest.set(pack, to);
      total += paid.cost(pack.entry, to);
    }
    if (total > most) return null;
    for (const [pack, to] of rest) {
      for (const { pack: other, rows } of pack.near) {
        const at = other.pick >= 0 ? other.pick : rest.get(other) ?? other.at;
        if (!goes(rows, to, at)) return null;
      }
    }
    return [...this.picked(), ...rest];
  }

  picked() { return this.trails.map(({ pack }) => [pack, pack.pick]); }

  /** The smallest set of upgrades that moves `pack` to a position `wanted` accepts and that may
   *  join the plan together, taking at most `budget` new slots: [[pack, position], ...], null
   *  when there is none, or INCONCLUSIVE.
   *  Among sets of that size, the one with the fewest new slots, then with the oldest versions.
   *  With `any`, the first set found of whatever size, which is much faster. */
  smallestSet(pack, wanted, budget, paid, any = false) {
    if (pack.moved || budget < (paid.targets.has(pack.entry) ? 0 : 1)) return null;
    if (pack.alone) return this.aloneTo(pack, wanted, budget, paid);
    const { catalog } = this;
    const impossible = [];
    const costOf = ({ entry }) => (at) => paid.cost(entry, at);
    this.prepare();
    const failed = this.failures(pack, budget);
    if (failed.size === (pack.count ??= listOf(pack.bits).length)) return null;
    if (catalog.effort > catalog.most) {
      catalog.inconclusive = true;
      return INCONCLUSIVE;
    }
    const open = listOf(this.begin(pack)).filter((at) => wanted(at) && !failed.has(at));
    const stop = Math.min(catalog.effort + MOST_IN_ONE, catalog.most);
    const before = catalog.effort;
    let stopped = false;
    let best = null;
    let most = budget;             // new slots a set may still take
    let size = any ? Infinity : 1;
    let larger = Infinity;         // the least size of the sets passed over as too large
    const inOrder = (each, list) => this.distinct(each, list, costOf(each)).sort((a, b) => (any ? b - a : a - b));
    const search = (cost) => {
      if ((any && best) || stopped) return;
      if (catalog.effort > stop) { stopped = true; return; }
      const { forced } = this;
      const spare = size - this.trails.length - forced.size;
      if (spare < 0) {
        larger = Math.min(larger, size - spare);
        return;
      }
      let sure = cost;             // what the set costs at the least
      for (const other of forced) if (!paid.targets.has(other.entry)) sure += 1;
      if (sure > most) return;
      if (!forced.size) {
        best = this.picked();
        most = cost - 1;           // from here on, only a cheaper one counts
        return;
      }
      if (any && (best = this.completion(cost, most, paid))) return;
      let fewest = null;
      let choices = null;
      for (const other of forced) {
        catalog.effort += 8 * other.cur.length + (spare > 0 ? 0 : 4 * other.near.length);
        const open = listOf(spare > 0 ? other.cur : this.withoutForcing(other));
        catalog.effort += 4 * open.length;
        if (spare === 0 && open.length < listOf(other.cur).length) larger = Math.min(larger, size + 1);
        if (!open.length) return;
        if (!choices || open.length < choices.length) { fewest = other; choices = open; }
      }
      for (const at of inOrder(fewest, choices)) {
        const next = cost + paid.cost(fewest.entry, at);
        if (next > most) continue;
        if (this.pick(fewest, at)) search(next);
        this.undo();
      }
    };
    do {
      larger = Infinity;
      const roots = open.filter((at) => {
        const { cost, count } = this.outlook(pack, at, paid);
        if (count > size && cost <= most) larger = Math.min(larger, count);
        return count <= size && cost <= most;
      });
      for (const at of inOrder(pack, roots)) {
        const cost = paid.cost(pack.entry, at);
        if (cost > most) continue;
        if (stopped || catalog.effort > stop) { stopped = true; break; }
        const works = this.pick(pack, at);
        if (works) search(cost);
        this.undo();
        if (!works) impossible.push(at);
      }
      size = larger;
    } while (!best && !stopped && size <= this.packs.size);
    if (!best && !stopped) for (const at of open) failed.add(at);
    if (impossible.length) this.discard(pack, impossible);
    if (!best && stopped) {
      catalog.inconclusive = true;
      return INCONCLUSIVE;
    }
    if (best) catalog.effort = Math.max(before, catalog.effort - FREE_WHEN_FOUND);
    return best;
  }

  /** The positions of `pack` that no set within the budget could reach before. That holds until
   *  something moves here: each slot paid since lowers what a set costs by at most the one slot it
   *  takes from the budget, which callers count from the same `Paid`. */
  failures(pack, budget) {
    if (pack.failed?.version !== this.version || budget > pack.failed.budget) {
      pack.failed = { version: this.version, budget, at: new Set() };
    }
    pack.failed.budget = budget;
    return pack.failed.at;
  }

  /** Takes releases that can never be in a set out of the candidates. */
  discard(pack, list) {
    for (const at of list) pack.bits[at >> 5] &= ~(1 << (at & 31));
    pack.changed += 1;
    pack.count = undefined;
    this.narrow([pack]);
  }

  /** What moving `pack` to `at` costs at the least with the packages it forces straight away, and
   *  how many packages that moves. */
  outlook(pack, at, paid) {
    let cost = paid.cost(pack.entry, at);
    let count = 1;
    for (const { pack: other, rows } of pack.near) {
      if (goes(rows, at, other.at)) continue;
      count += 1;
      if (other.moved) cost = Infinity;
      else if (!paid.targets.has(other.entry)) cost += 1;
    }
    return { cost, count };
  }

  aloneTo(pack, wanted, budget, paid) {
    const { entry, from } = pack;
    let to = -1;
    for (let at = entry.nextOffered[from + 1]; at < entry.versions.length; at = entry.nextOffered[at + 1]) {
      if (wanted(at) && paid.cost(entry, at) <= budget
        && (to < 0 || paid.cost(entry, at) < paid.cost(entry, to))) to = at;
    }
    return to < 0 ? null : [[pack, to]];
  }

  /** The positions left to `pack` that force no package beyond those forced already. */
  withoutForcing(pack) {
    const bits = pack.cur.slice();
    for (const { pack: other, back } of pack.near) {
      if (other.pick >= 0 || other.forced) continue;
      const row = other.at * back.width;
      for (let i = 0; i < bits.length; i += 1) bits[i] &= back.bits[row + i];
    }
    return bits;
  }

  /** The set of upgrades that moves `pack` to `to` with the largest sum of `gain(pack, position)`,
   *  as far as `work.most` steps, and a plan's total `work.effort`, find it. It takes at most
   *  `budget` new slots. */
  richestSet(pack, to, gain, budget, paid, work) {
    this.prepare();
    if (!has(pack.bits, to) || this.failures(pack, budget).has(to)) return null;
    if (this.outlook(pack, to, paid).cost > budget) {
      this.failures(pack, budget).add(to);
      return null;
    }
    const { catalog } = this;
    const spent = () => catalog.looked > work.effort || catalog.effort > catalog.most;
    if (spent()) return null;
    this.begin(pack);
    let best = null;
    let record = -Infinity;
    let steps = 0;
    const search = (total, cost) => {
      if ((steps += 1) > work.most || spent()) return;
      const { forced } = this;
      let sure = cost;
      for (const other of forced) if (!paid.targets.has(other.entry)) sure += 1;
      if (sure > budget) return;
      if (!forced.size) {
        if (total > record) { record = total; best = this.picked(); }
        return;
      }
      let fewest = null;
      let choices = null;
      for (const other of forced) {
        const open = listOf(other.cur);
        if (!choices || open.length < choices.length) { fewest = other; choices = open; }
      }
      if (best) {
        let hope = total;          // no set from here on gains more
        for (const other of forced) hope += listOf(other.cur).reduce((top, at) => Math.max(top, gain(other, at)), -Infinity);
        if (hope <= record) return;
      }
      const ordered = this.distinct(fewest, choices.reverse(), (at) => -gain(fewest, at))
        .sort((a, b) => gain(fewest, b) - gain(fewest, a) || b - a);
      for (const at of ordered) {
        if (this.pick(fewest, at)) search(total + gain(fewest, at), cost + paid.cost(fewest.entry, at));
        this.undo();
      }
    };
    const works = this.pick(pack, to);
    if (works) search(gain(pack, to), paid.cost(pack.entry, to));
    this.undo();
    if (!works) this.discard(pack, [to]);
    else if (!best && steps <= work.most && !spent()) this.failures(pack, budget).add(to);
    return best;
  }
}

/** Whether some search of this phase was inconclusive. */
export const ranOut = (catalog) => catalog.inconclusive;
