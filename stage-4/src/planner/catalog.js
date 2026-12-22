// Releases, yanks and advisory ranges as positions, so no policy compares versions per deployment.
// A package's releases are sorted once; an advisory becomes the spans [from, to) of positions it
// covers, and what a release requires becomes one such span of each package it names. The cost is one
// pass over releases, requirements and ranges, however many deployments run a package.
import { compareVersions, packageKey, splitPackageKey, versionKey } from '../versions.js';

/** The first position in sorted `versions` that is not older than `version`. */
function firstNotOlder(ecosystem, versions, version) {
  let low = 0;
  let high = versions.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (compareVersions(ecosystem, versions[middle], version) < 0) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** `ranges` as sorted spans of positions with a gap between any two of them. */
function spansOf({ ecosystem, versions }, ranges) {
  const spans = ranges
    .map(({ introduced, fixed }) => [
      introduced === null ? 0 : firstNotOlder(ecosystem, versions, introduced),
      fixed === null ? versions.length : firstNotOlder(ecosystem, versions, fixed)])
    .filter(([from, to]) => from < to)
    .sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [from, to] of spans) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

const NOTHING = new Map();
const NOWHERE = [0, 0];

export const covers = (spans, at) => spans.some(([from, to]) => from <= at && at < to);

/** One package: its releases oldest first, and at `nextOffered[i]` the first position from `i`
 *  on that is not yanked (or the number of releases when there is none). */
function packageEntry(key, released, yanked = []) {
  const { ecosystem, package: name } = splitPackageKey(key);
  const versions = [...released].sort((a, b) => compareVersions(ecosystem, a, b));
  const index = new Map(versions.map((version, i) => [versionKey(ecosystem, version), i]));
  const gone = new Set(yanked.map((version) => index.get(versionKey(ecosystem, version))));
  const nextOffered = new Array(versions.length + 1).fill(versions.length);
  for (let i = versions.length - 1; i >= 0; i -= 1) nextOffered[i] = gone.has(i) ? nextOffered[i + 1] : i;
  return {
    key, ecosystem, name, versions, index, nextOffered, shared: ecosystem !== 'plain',
    asked: new Map(),              // text as written -> position, filled by `positionOf`
    needs: new Array(versions.length).fill(NOTHING),   // what each release requires: entry -> [from, to)
    impossible: new Set(),         // releases that require a package nobody has released
    deps: new Set(),               // the packages some release here requires
    users: new Set(),              // the packages some release of which requires this one
  };
}

/** Puts what each release requires on the entries of both packages. */
function linkRequirements(packages, requires) {
  for (const [key, byVersion] of requires ?? []) {
    const entry = packages.get(key);
    for (const [version, wanted] of byVersion) {
      const at = positionOf(entry, version);
      const spans = new Map();
      for (const { package: name, range } of wanted) {
        const dep = packages.get(name);
        if (!dep) {
          entry.impossible.add(at);
          continue;
        }
        spans.set(dep, spansOf(dep, [range])[0] ?? NOWHERE);
        entry.deps.add(dep);
        dep.users.add(entry);
      }
      if (spans.size) entry.needs[at] = spans;
    }
  }
}

export function buildCatalog({ releases, yanked, requires, advisories }) {
  const packages = new Map();      // package key -> its entry
  for (const [key, released] of releases) packages.set(key, packageEntry(key, released, yanked?.get(key)));
  linkRequirements(packages, requires);
  const spans = new Map();         // advisory id -> its spans; none while nothing is released
  for (const [id, advisory] of advisories) {
    const entry = packages.get(packageKey(advisory.ecosystem, advisory.package));
    spans.set(id, entry ? spansOf(entry, advisory.ranges) : []);
  }
  return { packages, spans, pairs: new Map(), sites: new Map(), looked: 0, effort: 0, most: Infinity, inconclusive: false, missed: null };   // the last six are for site.js and check.js
}

/** The position of `version`, however it is written, or undefined when it is not released. */
export function positionOf(entry, version) {
  if (!entry.asked.has(version)) {
    entry.asked.set(version, entry.index.get(versionKey(entry.ecosystem, version)));
  }
  return entry.asked.get(version);
}

export const isOffered = (entry, at) => entry.nextOffered[at] === at;

/** The first position after `from` outside `spans`, or -1. `next[i]` is the first position from
 *  `i` on that counts: `nextOffered`, or a narrower choice made in the same form. */
export function oldestCloser(next, from, spans) {
  const end = next.length - 1;
  let at = next[from + 1];
  while (at < end) {
    const span = spans.find(([start, stop]) => start <= at && at < stop);
    if (!span) return at;
    at = next[span[1]];
  }
  return -1;
}

/** The slots a plan has in use: one per upgrade of a `plain` package, one per version of any
 *  other package however many deployments move to it. */
export class Paid {
  count = 0;
  targets = new Map();             // entry of a shared package -> its paid positions

  /** What one more upgrade to position `at` costs: 0 or 1 slot. */
  cost(entry, at) { return entry.shared && this.targets.get(entry)?.has(at) ? 0 : 1; }

  add(entry, at) {
    this.count += this.cost(entry, at);
    if (!entry.shared) return;
    if (!this.targets.has(entry)) this.targets.set(entry, new Set());
    this.targets.get(entry).add(at);
  }

  of(entry) { return [...(this.targets.get(entry) ?? [])]; }
}

export const upgradeTo = (entry, deploymentId, at) => ({
  deployment_id: deploymentId, ecosystem: entry.ecosystem, package: entry.name, version: entry.versions[at],
});
