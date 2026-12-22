import crypto from 'node:crypto';
import {
  ECOSYSTEMS,
  compareVersions,
  packageKey,
  parseVersion,
} from './versions.js';

export const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
export const PKG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const ECOSYSTEM_SET = new Set(ECOSYSTEMS);
const DIGITS_RE = /^[0-9]+$/;
const PLAIN_INT_RE = /^-?(0|[1-9][0-9]*)$/;
const AS_OF_RE = /^(0|[1-9][0-9]*)$/;
const UTF8_STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function toExactBigInt(v) {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isSafeInteger(v)) return BigInt(v);
  return null;
}

export function toNonNegDay(v) {
  const b = toExactBigInt(v);
  if (b === null || b < 0n) return null;
  return b;
}

export function toBoundedInt(v, min, max) {
  const b = toExactBigInt(v);
  if (b === null || b < BigInt(min) || b > BigInt(max)) return null;
  return Number(b);
}

export function isNonEmptyString(v) {
  return typeof v === 'string' && v.length > 0;
}

export function isValidId(v) {
  return typeof v === 'string' && ID_RE.test(v);
}

export function isValidPackageName(v) {
  return typeof v === 'string' && PKG_RE.test(v);
}

export function isValidEcosystem(v) {
  return typeof v === 'string' && ECOSYSTEM_SET.has(v);
}

export function isValidVersion(ecosystem, v) {
  return isValidEcosystem(ecosystem) && typeof v === 'string' && parseVersion(ecosystem, v) !== null;
}

export function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function hasExactKeys(obj, requiredKeys) {
  const keys = Object.keys(obj);
  if (keys.length !== requiredKeys.length) return false;
  for (const k of requiredKeys) {
    if (!hasOwn(obj, k)) return false;
  }
  return true;
}

export function hasOnlyKeys(obj, allowedSet) {
  for (const k of Object.keys(obj)) {
    if (!allowedSet.has(k)) return false;
  }
  return true;
}

export function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// A number in JSON text follows one of these characters. Unless one has a sign, 16 digits, a
// fraction or an exponent (or a string looks like it), every number is an exact plain integer.
const UNUSUAL_NUMBER_RE = /(?:^|[:[,])\s*(?:-|\d{16}|\d+[.eE])/;

/** Turns every number in a parsed `value` into a BigInt. */
function withBigInts(value) {
  if (typeof value === 'number') return BigInt(value);
  if (value === null || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (typeof item === 'number') value[key] = BigInt(item);
    else if (item !== null && typeof item === 'object') withBigInts(item);
  }
  return value;
}

/** JSON with integers as exact BigInts and any other number as NaN. */
export function parseJsonTextExact(text) {
  if (typeof text !== 'string' || text.length === 0) return { ok: false };
  try {
    if (!UNUSUAL_NUMBER_RE.test(text)) return { ok: true, value: withBigInts(JSON.parse(text)) };
    const value = JSON.parse(text, (_k, v, ctx) => {
      if (typeof v === 'number' && ctx && typeof ctx.source === 'string') {
        if (PLAIN_INT_RE.test(ctx.source)) {
          return BigInt(ctx.source);
        }
        return Number.NaN;
      }
      return v;
    });
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

export function parseJsonBufferExact(buf) {
  if (!buf || buf.length === 0) return { ok: false, message: 'empty JSON body' };
  let text;
  try {
    text = UTF8_STRICT.decode(buf);
  } catch {
    return { ok: false, message: 'invalid UTF-8 in request body' };
  }
  const parsed = parseJsonTextExact(text);
  if (!parsed.ok) return { ok: false, message: 'malformed JSON body' };
  return parsed;
}

export function stringifyJsonExact(value) {
  return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? JSON.rawJSON(v.toString()) : v));
}

export function canonicalJson(value) {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    let out = '[';
    for (let i = 0; i < value.length; i++) {
      if (i > 0) out += ',';
      out += canonicalJson(value[i]);
    }
    return out + ']';
  }
  const keys = Object.keys(value).sort();
  let out = '{';
  for (let i = 0; i < keys.length; i++) {
    if (i > 0) out += ',';
    const k = keys[i];
    out += JSON.stringify(k) + ':' + canonicalJson(value[k]);
  }
  return out + '}';
}

export function sha256Hex(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function fail(message) {
  return { ok: false, message };
}

function ok(value) {
  return { ok: true, value };
}

function parseOptionalEcosystem(obj) {
  if (!hasOwn(obj, 'ecosystem')) return ok('plain');
  if (!isValidEcosystem(obj.ecosystem)) return fail('invalid ecosystem');
  return ok(obj.ecosystem);
}

export function extractBearerToken(rawHeaders) {
  let found = null;
  let count = 0;
  for (let i = 0; i < rawHeaders.length; i += 2) {
    if (rawHeaders[i].toLowerCase() === 'authorization') {
      count++;
      found = rawHeaders[i + 1];
    }
  }
  if (count !== 1 || typeof found !== 'string') return null;
  if (!found.startsWith('Bearer ')) return null;
  const token = found.slice(7);
  if (token.length === 0) return null;
  return token;
}

export function extractIdempotencyKey(rawHeaders) {
  let found = null;
  let count = 0;
  for (let i = 0; i < rawHeaders.length; i += 2) {
    if (rawHeaders[i].toLowerCase() === 'idempotency-key') {
      count++;
      found = rawHeaders[i + 1];
    }
  }
  if (count === 0) return fail('missing Idempotency-Key header');
  if (count > 1) return fail('duplicate Idempotency-Key header');
  if (typeof found !== 'string' || found.length < 1 || found.length > 200) {
    return fail('Idempotency-Key must be 1 to 200 characters');
  }
  for (let i = 0; i < found.length; i++) {
    const c = found.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) {
      return fail('Idempotency-Key contains control characters');
    }
  }
  return ok(found);
}

export function validateWindows(windows) {
  if (!Array.isArray(windows) || windows.length === 0) {
    return fail('windows must be a non-empty array');
  }
  const seen = new Set();
  const out = [];
  for (const w of windows) {
    const n = toBoundedInt(w, 0, 6);
    if (n === null) {
      return fail('windows entries must be integers from 0 to 6');
    }
    if (seen.has(n)) {
      return fail('windows entries must be distinct');
    }
    seen.add(n);
    out.push(n);
  }
  return ok(out);
}

function validateSingleRange(ecosystem, r) {
  if (!isPlainObject(r) || !hasExactKeys(r, ['introduced', 'fixed'])) {
    return fail('each range must have introduced and fixed fields');
  }
  const { introduced, fixed } = r;
  if (introduced !== null && !isValidVersion(ecosystem, introduced)) {
    return fail('invalid range introduced version');
  }
  if (fixed !== null && !isValidVersion(ecosystem, fixed)) {
    return fail('invalid range fixed version');
  }
  if (introduced !== null && fixed !== null && compareVersions(ecosystem, introduced, fixed) >= 0) {
    return fail('range introduced must be older than fixed');
  }
  return ok({ introduced, fixed });
}

export function validateRanges(ecosystem, ranges) {
  if (!Array.isArray(ranges) || ranges.length < 1 || ranges.length > 10) {
    return fail('ranges must contain 1 to 10 items');
  }
  const out = [];
  for (const r of ranges) {
    const res = validateSingleRange(ecosystem, r);
    if (!res.ok) return res;
    out.push(res.value);
  }
  return ok(out);
}

export function validateReleaseRequires(ecosystem, ownPackage, requires) {
  if (!Array.isArray(requires) || requires.length > 10) {
    return fail('requires must be an array of 0 to 10 items');
  }
  const seen = new Set();
  const out = [];
  for (const item of requires) {
    if (!isPlainObject(item) || !hasExactKeys(item, ['package', 'range'])) {
      return fail('each requirement must have exact package and range fields');
    }
    if (!isValidPackageName(item.package)) {
      return fail('invalid package name in requires');
    }
    if (item.package === ownPackage) {
      return fail('release cannot require its own package');
    }
    if (seen.has(item.package)) {
      return fail('duplicate package in requires');
    }
    const r = validateSingleRange(ecosystem, item.range);
    if (!r.ok) return r;
    seen.add(item.package);
    out.push({ package: item.package, range: r.value });
  }
  return ok(out);
}

export function validateResetBody(body) {
  if (!isPlainObject(body) || !hasExactKeys(body, ['teams', 'deployments', 'feed_token', 'scanner_token', 'ops_token'])) {
    return fail('invalid reset payload fields');
  }
  const { teams, deployments, feed_token, scanner_token, ops_token } = body;
  if (!isNonEmptyString(feed_token) || !isNonEmptyString(scanner_token) || !isNonEmptyString(ops_token)) {
    return fail('role tokens must be non-empty strings');
  }
  if (!Array.isArray(teams) || !Array.isArray(deployments)) {
    return fail('teams and deployments must be arrays');
  }

  const tokenSet = new Set([feed_token, scanner_token, ops_token]);
  if (tokenSet.size !== 3) {
    return fail('tokens must be unique');
  }

  const teamIds = new Set();
  const normTeams = [];
  for (const t of teams) {
    if (!isPlainObject(t) || !hasExactKeys(t, ['team_id', 'token'])) {
      return fail('invalid team object');
    }
    if (!isValidId(t.team_id) || teamIds.has(t.team_id)) {
      return fail('invalid or duplicate team_id');
    }
    if (!isNonEmptyString(t.token) || tokenSet.has(t.token)) {
      return fail('invalid or duplicate team token');
    }
    teamIds.add(t.team_id);
    tokenSet.add(t.token);
    normTeams.push({ team_id: t.team_id, token: t.token });
  }

  const depIds = new Set();
  const normDeps = [];
  for (const d of deployments) {
    if (!isPlainObject(d) || !hasExactKeys(d, ['deployment_id', 'team_id', 'criticality', 'windows'])) {
      return fail('invalid deployment object');
    }
    if (!isValidId(d.deployment_id) || depIds.has(d.deployment_id)) {
      return fail('invalid or duplicate deployment_id');
    }
    if (!isValidId(d.team_id) || !teamIds.has(d.team_id)) {
      return fail('deployment team_id must reference a listed team');
    }
    const crit = toBoundedInt(d.criticality, 1, 5);
    if (crit === null) {
      return fail('criticality must be an integer from 1 to 5');
    }
    const w = validateWindows(d.windows);
    if (!w.ok) return w;
    depIds.add(d.deployment_id);
    normDeps.push({
      deployment_id: d.deployment_id,
      team_id: d.team_id,
      criticality: crit,
      windows: w.value,
    });
  }

  return ok({
    teams: normTeams,
    deployments: normDeps,
    feed_token,
    scanner_token,
    ops_token,
  });
}

const TOKEN_ALLOWED = new Set(['day', 'token', 'role', 'team_id']);

export function validateTokenBody(body) {
  if (!isPlainObject(body) || !hasOnlyKeys(body, TOKEN_ALLOWED)) {
    return fail('invalid token request fields');
  }
  if (!hasOwn(body, 'day') || !hasOwn(body, 'token')) {
    return fail('day and token are required');
  }
  const hasRole = hasOwn(body, 'role');
  const hasTeam = hasOwn(body, 'team_id');
  if (hasRole === hasTeam) {
    return fail('exactly one of role or team_id is required');
  }
  const day = toNonNegDay(body.day);
  if (day === null) {
    return fail('day must be a non-negative integer');
  }
  if (!isNonEmptyString(body.token)) {
    return fail('token must be a non-empty string');
  }
  if (hasRole) {
    if (body.role !== 'feed' && body.role !== 'scanner') {
      return fail('role must be feed or scanner');
    }
    return ok({ role: body.role, token: body.token, day });
  }
  if (!isValidId(body.team_id)) {
    return fail('invalid team_id');
  }
  return ok({ team_id: body.team_id, token: body.token, day });
}

const RELEASE_ALLOWED = new Set(['ecosystem', 'package', 'version', 'day', 'requires']);
const YANK_ALLOWED = new Set(['ecosystem', 'package', 'version', 'day']);

export function validateReleaseBody(body) {
  if (!isPlainObject(body) || !hasOnlyKeys(body, RELEASE_ALLOWED)) {
    return fail('invalid release fields');
  }
  if (!hasOwn(body, 'package') || !hasOwn(body, 'version') || !hasOwn(body, 'day')) {
    return fail('package, version, and day are required');
  }
  const eco = parseOptionalEcosystem(body);
  if (!eco.ok) return eco;
  if (!isValidPackageName(body.package)) {
    return fail('invalid package name');
  }
  if (!isValidVersion(eco.value, body.version)) {
    return fail('invalid version for ecosystem');
  }
  const day = toNonNegDay(body.day);
  if (day === null) {
    return fail('day must be a non-negative integer');
  }
  let requires = [];
  if (hasOwn(body, 'requires')) {
    const reqRes = validateReleaseRequires(eco.value, body.package, body.requires);
    if (!reqRes.ok) return reqRes;
    requires = reqRes.value;
  }
  return ok({ ecosystem: eco.value, package: body.package, version: body.version, day, requires });
}

export function validateYankBody(body) {
  if (!isPlainObject(body) || !hasOnlyKeys(body, YANK_ALLOWED)) {
    return fail('invalid yank fields');
  }
  if (!hasOwn(body, 'package') || !hasOwn(body, 'version') || !hasOwn(body, 'day')) {
    return fail('package, version, and day are required');
  }
  const eco = parseOptionalEcosystem(body);
  if (!eco.ok) return eco;
  if (!isValidPackageName(body.package)) {
    return fail('invalid package name');
  }
  if (!isValidVersion(eco.value, body.version)) {
    return fail('invalid version for ecosystem');
  }
  const day = toNonNegDay(body.day);
  if (day === null) {
    return fail('day must be a non-negative integer');
  }
  return ok({ ecosystem: eco.value, package: body.package, version: body.version, day });
}

export function validateFreezeBody(body) {
  if (!isPlainObject(body) || !hasExactKeys(body, ['deployment_id', 'from', 'until', 'day'])) {
    return fail('invalid freeze fields');
  }
  if (!isValidId(body.deployment_id)) {
    return fail('invalid deployment_id');
  }
  const day = toNonNegDay(body.day);
  if (day === null) {
    return fail('day must be a non-negative integer');
  }
  const from = toNonNegDay(body.from);
  if (from === null || from < day) {
    return fail('from must be a day at least day');
  }
  const until = toNonNegDay(body.until);
  if (until === null || until < from) {
    return fail('until must be a day at least from');
  }
  return ok({ deployment_id: body.deployment_id, from, until, day });
}

const ADVISORY_ALLOWED = new Set(['advisory_id', 'ecosystem', 'package', 'ranges', 'severity', 'likelihood', 'day']);

export function validateAdvisoryBody(body) {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ADVISORY_ALLOWED)) {
    return fail('invalid advisory fields');
  }
  for (const k of ['advisory_id', 'package', 'ranges', 'severity', 'likelihood', 'day']) {
    if (!hasOwn(body, k)) return fail(`missing advisory field ${k}`);
  }
  const eco = parseOptionalEcosystem(body);
  if (!eco.ok) return eco;
  if (!isValidId(body.advisory_id)) {
    return fail('invalid advisory_id');
  }
  if (!isValidPackageName(body.package)) {
    return fail('invalid package name');
  }
  const ranges = validateRanges(eco.value, body.ranges);
  if (!ranges.ok) return ranges;
  const severity = toBoundedInt(body.severity, 0, 100);
  if (severity === null) {
    return fail('severity must be an integer from 0 to 100');
  }
  const likelihood = toBoundedInt(body.likelihood, 0, 1000);
  if (likelihood === null) {
    return fail('likelihood must be an integer from 0 to 1000');
  }
  const day = toNonNegDay(body.day);
  if (day === null) {
    return fail('day must be a non-negative integer');
  }
  return ok({
    advisory_id: body.advisory_id,
    ecosystem: eco.value,
    package: body.package,
    ranges: ranges.value,
    severity,
    likelihood,
    day,
  });
}

/** `since` is null when the body has none. */
export function validateExploitedBody(body) {
  if (!isPlainObject(body) || !hasOwn(body, 'day') || !hasOnlyKeys(body, new Set(['day', 'since']))) {
    return fail('invalid exploited body fields');
  }
  const day = toNonNegDay(body.day);
  if (day === null) {
    return fail('day must be a non-negative integer');
  }
  if (!hasOwn(body, 'since')) return ok({ day, since: null });
  const since = toNonNegDay(body.since);
  if (since === null || since > day) {
    return fail('since must be an integer from 0 to day');
  }
  return ok({ day, since });
}

/** An amendment of an advisory of `ecosystem`; what it leaves alone is null. */
export function validateAmendmentBody(body, ecosystem) {
  if (!isPlainObject(body) || !hasOwn(body, 'day')
    || !hasOnlyKeys(body, new Set(['day', 'ranges', 'severity']))) {
    return fail('invalid amendment fields');
  }
  if (!hasOwn(body, 'ranges') && !hasOwn(body, 'severity')) {
    return fail('at least one of ranges or severity is required');
  }
  const day = toNonNegDay(body.day);
  if (day === null) {
    return fail('day must be a non-negative integer');
  }
  let ranges = null;
  if (hasOwn(body, 'ranges')) {
    const checked = validateRanges(ecosystem, body.ranges);
    if (!checked.ok) return checked;
    ranges = checked.value;
  }
  let severity = null;
  if (hasOwn(body, 'severity')) {
    severity = toBoundedInt(body.severity, 0, 100);
    if (severity === null) {
      return fail('severity must be an integer from 0 to 100');
    }
  }
  return ok({ day, ranges, severity });
}

export function validateWithdrawalBody(body) {
  if (!isPlainObject(body) || !hasExactKeys(body, ['day'])) {
    return fail('invalid withdrawal fields');
  }
  const day = toNonNegDay(body.day);
  return day === null ? fail('day must be a non-negative integer') : ok({ day });
}

export function validateAcceptanceBody(body) {
  if (!isPlainObject(body) || !hasExactKeys(body, ['deployment_id', 'advisory_id', 'until', 'day'])) {
    return fail('invalid acceptance fields');
  }
  if (!isValidId(body.deployment_id) || !isValidId(body.advisory_id)) {
    return fail('invalid deployment_id or advisory_id');
  }
  const day = toNonNegDay(body.day);
  if (day === null) {
    return fail('day must be a non-negative integer');
  }
  const until = toNonNegDay(body.until);
  if (until === null || until < day) {
    return fail('until must be a day at least day');
  }
  return ok({ deployment_id: body.deployment_id, advisory_id: body.advisory_id, until, day });
}

const SCAN_ITEM_ALLOWED = new Set(['ecosystem', 'package', 'version']);

export function validateScanBody(body) {
  if (!isPlainObject(body) || !hasExactKeys(body, ['day', 'packages'])) {
    return fail('invalid scan body fields');
  }
  const day = toNonNegDay(body.day);
  if (day === null) {
    return fail('day must be a non-negative integer');
  }
  if (!Array.isArray(body.packages)) {
    return fail('packages must be an array');
  }
  const seen = new Set();
  const packages = [];
  for (const item of body.packages) {
    if (!isPlainObject(item) || !hasOnlyKeys(item, SCAN_ITEM_ALLOWED)) {
      return fail('invalid package entry in scan');
    }
    if (!hasOwn(item, 'package') || !hasOwn(item, 'version')) {
      return fail('scan package entry requires package and version');
    }
    const eco = parseOptionalEcosystem(item);
    if (!eco.ok) return eco;
    if (!isValidPackageName(item.package)) {
      return fail('invalid package name in scan');
    }
    const pk = packageKey(eco.value, item.package);
    if (seen.has(pk)) {
      return fail('duplicate package in scan');
    }
    if (!isValidVersion(eco.value, item.version)) {
      return fail('invalid package version in scan');
    }
    seen.add(pk);
    packages.push({ ecosystem: eco.value, package: item.package, version: item.version });
  }
  return ok({ day, packages });
}

const CHANGE_ALLOWED = new Set(['day', 'criticality', 'windows']);

export function validateChangeBody(body) {
  if (!isPlainObject(body) || !hasOnlyKeys(body, CHANGE_ALLOWED)) {
    return fail('invalid change body fields');
  }
  if (!hasOwn(body, 'day')) {
    return fail('day is required');
  }
  const hasCrit = hasOwn(body, 'criticality');
  const hasWin = hasOwn(body, 'windows');
  if (!hasCrit && !hasWin) {
    return fail('at least one of criticality or windows is required');
  }
  const day = toNonNegDay(body.day);
  if (day === null) {
    return fail('day must be a non-negative integer');
  }
  const out = { day };
  if (hasCrit) {
    const crit = toBoundedInt(body.criticality, 1, 5);
    if (crit === null) {
      return fail('criticality must be an integer from 1 to 5');
    }
    out.criticality = crit;
  }
  if (hasWin) {
    const w = validateWindows(body.windows);
    if (!w.ok) return w;
    out.windows = w.value;
  }
  return ok(out);
}

export function validatePlanBody(body) {
  if (!isPlainObject(body) || !hasExactKeys(body, ['day', 'slots'])) {
    return fail('invalid plan body fields');
  }
  const day = toNonNegDay(body.day);
  if (day === null) {
    return fail('day must be a non-negative integer');
  }
  const slots = toBoundedInt(body.slots, 0, 1000);
  if (slots === null) {
    return fail('slots must be an integer from 0 to 1000');
  }
  return ok({ day, slots });
}

const EXPOSURES_QUERY_ALLOWED = new Set(['deployment_id', 'limit', 'after', 'ecosystem', 'as_of', 'known']);

export function parseAsOfParam(rawValue, floor = 0n, highestDay = 0n) {
  if (typeof rawValue !== 'string' || !AS_OF_RE.test(rawValue)) {
    return fail('as_of must be a non-negative integer without sign or leading zeroes');
  }
  const day = BigInt(rawValue);
  if (day < floor || day > highestDay) {
    return fail('as_of must be between the history floor and the highest accepted day');
  }
  return ok(day);
}

/** The `as_of` and `known` of a query as days; null when left out. `floors` are the earliest days
 *  each may name, both at most `highestDay`. */
function parseReadDays(raw, { asOfFloor = 0n, knownFloor = 0n, highestDay = 0n }) {
  let asOf = null;
  if (hasOwn(raw, 'as_of')) {
    const parsed = parseAsOfParam(raw.as_of, asOfFloor, highestDay);
    if (!parsed.ok) return parsed;
    asOf = parsed.value;
  }
  if (!hasOwn(raw, 'known')) return ok({ asOf, known: null });
  if (asOf === null) return fail('known needs as_of');
  if (!AS_OF_RE.test(raw.known)) {
    return fail('known must be a non-negative integer without sign or leading zeroes');
  }
  const known = BigInt(raw.known);
  if (known < asOf || known < knownFloor || known > highestDay) {
    return fail('known must be between as_of and the highest accepted day');
  }
  return ok({ asOf, known });
}

/** A query that may hold only `as_of` and, `withKnown`, `known`. */
export function validateReadDaysQuery(searchParams, days, withKnown) {
  const raw = {};
  for (const [k, v] of searchParams.entries()) {
    if (!(k === 'as_of' || (withKnown && k === 'known')) || hasOwn(raw, k)) {
      return fail('unknown or duplicate query parameter');
    }
    raw[k] = v;
  }
  return parseReadDays(raw, days);
}

export function validateExposuresQuery(searchParams, days = {}) {
  const seen = new Set();
  const raw = {};
  for (const [k, v] of searchParams.entries()) {
    if (!EXPOSURES_QUERY_ALLOWED.has(k) || seen.has(k)) {
      return fail('unknown or duplicate query parameter');
    }
    seen.add(k);
    raw[k] = v;
  }

  let limit = 100;
  if (hasOwn(raw, 'limit')) {
    if (!DIGITS_RE.test(raw.limit)) {
      return fail('limit must be an integer from 1 to 500');
    }
    const n = Number(raw.limit);
    if (!Number.isSafeInteger(n) || n < 1 || n > 500) {
      return fail('limit must be an integer from 1 to 500');
    }
    limit = n;
  }

  let after = null;
  if (hasOwn(raw, 'after')) {
    const parts = raw.after.split('/');
    if (parts.length !== 2 || !isValidId(parts[0]) || !isValidId(parts[1])) {
      return fail('after must be <deployment_id>/<advisory_id>');
    }
    after = [parts[0], parts[1]];
  }

  let ecosystem = null;
  if (hasOwn(raw, 'ecosystem')) {
    if (!isValidEcosystem(raw.ecosystem)) {
      return fail('invalid ecosystem filter');
    }
    ecosystem = raw.ecosystem;
  }

  const parsed = parseReadDays(raw, days);
  if (!parsed.ok) return parsed;

  const deploymentId = hasOwn(raw, 'deployment_id') ? raw.deployment_id : null;
  return ok({ deploymentId, limit, after, ecosystem, ...parsed.value });
}
