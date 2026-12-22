// Releases, yanks and advisory ranges as positions, so no policy compares versions per deployment.
// A package's releases are sorted once; an advisory becomes the spans [from, to) of positions it
// covers. The cost is one pass over releases and ranges, however many deployments run a package.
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
  };
}

export function buildCatalog({ releases, yanked, advisories }) {
  const packages = new Map();      // package key -> its entry
  for (const [key, released] of releases) packages.set(key, packageEntry(key, released, yanked?.get(key)));
  const spans = new Map();         // advisory id -> its spans; none while nothing is released
  for (const [id, advisory] of advisories) {
    const entry = packages.get(packageKey(advisory.ecosystem, advisory.package));
    spans.set(id, entry ? spansOf(entry, advisory.ranges) : []);
  }
  return { packages, spans };
}

/** The position of `version`, however it is written, or undefined when it is not released. */
export function positionOf(entry, version) {
  if (!entry.asked.has(version)) {
    entry.asked.set(version, entry.index.get(versionKey(entry.ecosystem, version)));
  }
  return entry.asked.get(version);
}

export const isOffered = (entry, at) => entry.nextOffered[at] === at;

/** The position of the oldest offered release after `from` outside `spans`, or -1. */
export function oldestCloser(entry, from, spans) {
  let at = entry.nextOffered[from + 1];
  while (at < entry.versions.length) {
    const span = spans.find(([start, end]) => start <= at && at < end);
    if (!span) return at;
    at = entry.nextOffered[span[1]];
  }
  return -1;
}

/** What one upgrade to position `at` pays for: `plain` upgrades pay each, others share. */
export const slotKey = (entry, deploymentId, at) =>
  (entry.shared ? `${entry.key} ${at}` : `${entry.key} ${deploymentId}`);

export const upgradeTo = (entry, deploymentId, at) => ({
  deployment_id: deploymentId, ecosystem: entry.ecosystem, package: entry.name, version: entry.versions[at],
});
