// Versions and ranges (spec section 3). A version is MAJOR.MINOR.PATCH, compared as numbers.

const PATTERN = /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
const MEMO_LIMIT = 50_000;
const memo = new Map();

/** `[major, minor, patch]`, or null when `text` is not a version. */
export function parseVersion(text) {
  if (typeof text !== 'string') return null;
  const known = memo.get(text);
  if (known) return known;
  const found = PATTERN.exec(text);
  // `$` never matches before a trailing newline in JavaScript, so the whole text is checked.
  if (!found) return null;
  const parts = [Number(found[1]), Number(found[2]), Number(found[3])];
  if (memo.size >= MEMO_LIMIT) memo.clear();
  memo.set(text, parts);
  return parts;
}

/** Negative, zero or positive as version `a` is older than, equal to or newer than `b`. */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** Whether `version` is inside any of `ranges`: introduced <= version < fixed, null is open. */
export function inside(version, ranges) {
  return ranges.some(({ introduced, fixed }) =>
    (introduced === null || compareVersions(version, introduced) >= 0)
    && (fixed === null || compareVersions(version, fixed) < 0));
}
