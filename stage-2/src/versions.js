// Ecosystems, packages, versions and ranges (stage-1 section 3; stage 2, "Ecosystems" and
// "Versions"). A package is its ecosystem and its name; each ecosystem orders versions its own way.

export const ECOSYSTEMS = ['plain', 'wren', 'heron', 'crane'];
const LONGEST = 64;

const N = '(0|[1-9][0-9]{0,8})';
const IDENTIFIERS = '[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*';
const PLAIN = new RegExp(`^${N}\\.${N}\\.${N}$`);
const WREN = new RegExp(`^${N}\\.${N}\\.${N}(?:-(${IDENTIFIERS}))?(?:\\+${IDENTIFIERS})?$`);
const HERON = new RegExp(`^(?:${N}!)?((?:0|[1-9][0-9]{0,8})(?:\\.(?:0|[1-9][0-9]{0,8})){0,4})`
  + `(?:(a|b|rc)${N}|\\.(post|dev)${N})?$`);
const CRANE = new RegExp(`^(?:${N}:)?([0-9][0-9A-Za-z.+~]*)(?:-([0-9A-Za-z.+~]+))?$`);
const NUMBER = new RegExp(`^${N}$`);

const HERON_RELEASE_LENGTH = 5;
const HERON_SUFFIX = { dev: 0, a: 1, b: 2, rc: 3, none: 4, post: 5 };

// Every version becomes a flat list that compares item by item from the left. The items at one
// position are numbers or strings; where both can meet (wren), a number before them tells which.

function plain(text) {
  const found = PLAIN.exec(text);
  return found && [Number(found[1]), Number(found[2]), Number(found[3])];
}

function wren(text) {
  const found = WREN.exec(text);
  if (!found) return null;
  const order = [Number(found[1]), Number(found[2]), Number(found[3]), found[4] === undefined ? 1 : 0];
  if (found[4] === undefined) return order;
  for (const identifier of found[4].split('.')) {
    if (!/^[0-9]+$/.test(identifier)) order.push(1, identifier);
    else if (NUMBER.test(identifier)) order.push(2, Number(identifier));     // newer than text
    else return null;
  }
  order.push(0);                   // the end: older than any further identifier
  return order;
}

function heron(text) {
  const found = HERON.exec(text);
  if (!found) return null;
  const [, epoch, release, early, earlyNumber, other, otherNumber] = found;
  const numbers = release.split('.').map(Number);
  while (numbers.length < HERON_RELEASE_LENGTH) numbers.push(0);
  return [Number(epoch ?? 0), ...numbers, HERON_SUFFIX[early ?? other ?? 'none'],
    Number(earlyNumber ?? otherNumber ?? 0)];
}

/** `~` is older than the end of a run (0), then letters, `.` and `+`. */
function craneCharacter(character) {
  if (character === '~') return -1;
  if (character === '.') return 1000;
  if (character === '+') return 1001;
  return character.charCodeAt(0);
}

/** Adds a part as alternating runs: the characters that are not digits, 0, then a number. */
function addCranePart(order, part) {
  for (const [run, text, digits] of part.matchAll(/([^0-9]*)([0-9]*)/g)) {
    if (run === '') break;
    for (const character of text) order.push(craneCharacter(character));
    order.push(0, Number(digits || 0));
  }
  order.push(0, 0);                // the end of the part reads as an empty run and 0
}

function crane(text) {
  const found = CRANE.exec(text);
  if (!found || /[0-9]{10}/.test(text)) return null;
  const order = [Number(found[1] ?? 0)];
  addCranePart(order, found[2]);
  addCranePart(order, found[3] ?? '0');
  return order;
}

const PARSERS = { plain, wren, heron, crane };
const MEMO_LIMIT = 50_000;
const memos = Object.fromEntries(ECOSYSTEMS.map((ecosystem) => [ecosystem, new Map()]));

/** What `text` sorts by in `ecosystem`, or null when it is not one of its versions
 *  or there is no such ecosystem. */
export function parseVersion(ecosystem, text) {
  const memo = Object.hasOwn(memos, ecosystem) ? memos[ecosystem] : undefined;
  if (!memo || typeof text !== 'string' || text.length > LONGEST) return null;
  const known = memo.get(text);
  if (known) return known;
  const order = PARSERS[ecosystem](text);
  if (!order) return null;
  if (memo.size >= MEMO_LIMIT) memo.clear();
  memo.set(text, order);
  return order;
}

/** Negative, zero or positive as version `a` is older than, the same as or newer than `b`. */
export function compareVersions(ecosystem, a, b) {
  const x = parseVersion(ecosystem, a);
  const y = parseVersion(ecosystem, b);
  const length = Math.min(x.length, y.length);
  for (let i = 0; i < length; i += 1) {
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return x.length - y.length;
}

/** A string that two texts share exactly when they are the same version: a key for maps. */
export const versionKey = (ecosystem, text) => parseVersion(ecosystem, text).join(' ');

/** Whether `version` is inside any of `ranges`: introduced <= version < fixed, null is open. */
export function inside(ecosystem, version, ranges) {
  return ranges.some(({ introduced, fixed }) =>
    (introduced === null || compareVersions(ecosystem, version, introduced) >= 0)
    && (fixed === null || compareVersions(ecosystem, version, fixed) < 0));
}

/** The key of a package in maps, `heron/libz`; in key order, packages are in record order. */
export const packageKey = (ecosystem, name) => `${ecosystem}/${name}`;

/** `{ ecosystem, package }` of a key made by `packageKey`. */
export function splitPackageKey(key) {
  const slash = key.indexOf('/');
  return { ecosystem: key.slice(0, slash), package: key.slice(slash + 1) };
}
