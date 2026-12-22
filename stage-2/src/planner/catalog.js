// Releases and advisory ranges as positions, so no policy compares versions per deployment.
// A package's releases are sorted once; an advisory becomes the spans [from, to) of positions it
// covers. The cost is one pass over releases and ranges, however many deployments run a package.
import { compareVersions } from '../versions.js';

/** The first position in sorted `versions` that is not older than `version`. */
function position(versions, version) {
  let low = 0;
  let high = versions.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (compareVersions(versions[middle], version) < 0) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** `ranges` as sorted spans of positions with a gap between any two of them. */
function spansOf(versions, ranges) {
  const spans = ranges
    .map(({ introduced, fixed }) => [
      introduced === null ? 0 : position(versions, introduced),
      fixed === null ? versions.length : position(versions, fixed)])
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

export function buildCatalog({ releases, advisories }) {
  const packages = new Map();      // name -> { versions: oldest first, index: version -> position }
  for (const [name, released] of releases) {
    const versions = [...released].sort(compareVersions);
    packages.set(name, { versions, index: new Map(versions.map((version, i) => [version, i])) });
  }
  const spans = new Map();         // advisory id -> its spans; none while nothing is released
  for (const [id, { package: name, ranges }] of advisories) {
    spans.set(id, spansOf(packages.get(name)?.versions ?? [], ranges));
  }
  return { packages, spans };
}

/** The oldest release newer than `running` outside every range of `advisory`, or null. */
export function oldestCloser(catalog, running, advisory) {
  const { versions, index } = catalog.packages.get(advisory.package);
  const next = index.get(running) + 1;
  const span = catalog.spans.get(advisory.advisory_id).find(([from, to]) => from <= next && next < to);
  return versions[span ? span[1] : next] ?? null;
}
