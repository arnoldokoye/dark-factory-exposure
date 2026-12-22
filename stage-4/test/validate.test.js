import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  canonicalJson,
  extractBearerToken,
  extractIdempotencyKey,
  parseAsOfParam,
  parseJsonBufferExact,
  stringifyJsonExact,
  validateAdvisoryBody,
  parseJsonTextExact,
  validateReadDaysQuery,
  validateChangeBody,
  validateExposuresQuery,
  validateFreezeBody,
  validatePlanBody,
  validateReleaseBody,
  validateScanBody,
  validateTokenBody,
  validateYankBody,
} from '../src/validate.js';
import { slaDays } from '../src/state.js';
import { createApp } from '../src/server.js';

test('SLA fix_by offsets match §9 boundaries', () => {
  assert.equal(slaDays(100), 7n);
  assert.equal(slaDays(90), 7n);
  assert.equal(slaDays(89), 30n);
  assert.equal(slaDays(70), 30n);
  assert.equal(slaDays(69), 90n);
  assert.equal(slaDays(40), 90n);
  assert.equal(slaDays(39), 180n);
  assert.equal(slaDays(0), 180n);
});

test('header extraction rejects duplicates, empty, and oversized keys', () => {
  assert.equal(extractBearerToken(['Authorization', 'Bearer abc']), 'abc');
  assert.equal(extractBearerToken(['Authorization', 'Bearer ']), null);
  assert.equal(extractBearerToken(['Authorization', 'Basic abc']), null);
  assert.equal(extractBearerToken(['Authorization', 'Bearer a', 'Authorization', 'Bearer b']), null);

  assert.equal(extractIdempotencyKey(['Idempotency-Key', 'k1']).ok, true);
  assert.equal(extractIdempotencyKey(['idempotency-key', 'k1', 'Idempotency-Key', 'k1']).ok, false);
  assert.equal(extractIdempotencyKey(['Idempotency-Key', '']).ok, false);
  assert.equal(extractIdempotencyKey(['Idempotency-Key', 'a'.repeat(200)]).ok, true);
  assert.equal(extractIdempotencyKey(['Idempotency-Key', 'a'.repeat(201)]).ok, false);
});

test('exact BigInt day, strict UTF-8, name, version, range, and strict key validation', () => {
  // Exact unbounded BigInt days accepted; JS float / non-plain numbers rejected
  assert.equal(validateReleaseBody({ package: 'libz', version: '1.0.0', day: 9007199254740993n }).ok, true);
  assert.equal(validateReleaseBody({ package: 'libz', version: '1.0.0', day: 10n ** 40n }).ok, true);
  assert.equal(validateReleaseBody({ package: 'libz', version: '1.0.0', day: -1n }).ok, false);
  assert.equal(validateReleaseBody({ package: 'libz', version: '1.0.0', day: 1.5 }).ok, false);
  assert.equal(validateReleaseBody({ package: 'libz', version: '1.0.0', day: true }).ok, false);
  // Strict UTF-8 and lossless JSON roundtrip
  const badUtf8 = Buffer.concat([Buffer.from('{"day":0,"token":"'), Buffer.from([0xff, 0xfe]), Buffer.from('"}')]);
  assert.equal(parseJsonBufferExact(badUtf8).ok, false);
  const bigParsed = parseJsonBufferExact(Buffer.from('{"day":9007199254741019}'));
  assert.equal(bigParsed.ok, true);
  assert.equal(bigParsed.value.day, 9007199254741019n);
  assert.equal(stringifyJsonExact(bigParsed.value), '{"day":9007199254741019}');
  // Float 1.0 in JSON rejected for integer field
  const floatParsed = parseJsonBufferExact(Buffer.from('{"package":"libz","version":"1.0.0","day":1.0}'));
  assert.equal(floatParsed.ok, true);
  assert.equal(validateReleaseBody(floatParsed.value).ok, false);
  assert.equal(validateReleaseBody({ package: 'Libz', version: '1.0.0', day: 0 }).ok, false);
  assert.equal(validateReleaseBody({ package: '-libz', version: '1.0.0', day: 0 }).ok, false);
  assert.equal(validateReleaseBody({ package: 'a'.repeat(64), version: '0.0.0', day: 0 }).ok, true);
  assert.equal(validateReleaseBody({ package: 'a'.repeat(65), version: '0.0.0', day: 0 }).ok, false);
  assert.equal(validateReleaseBody({ package: 'libz', version: '999999999.0.0', day: 0 }).ok, true);
  assert.equal(validateReleaseBody({ package: 'libz', version: '1000000000.0.0', day: 0 }).ok, false);
  assert.equal(validateReleaseBody({ package: 'libz', version: '01.0.0', day: 0 }).ok, false);

  // Ranges: both null ok, equal/reversed rejected, 1..10 count
  assert.equal(validateAdvisoryBody({
    advisory_id: 'A_1.:-',
    package: 'libz',
    ranges: [{ introduced: null, fixed: null }],
    severity: 0,
    likelihood: 1000,
    day: 0,
  }).ok, true);
  assert.equal(validateAdvisoryBody({
    advisory_id: 'A1',
    package: 'libz',
    ranges: [{ introduced: '1.2.0', fixed: '1.2.0' }],
    severity: 50,
    likelihood: 0,
    day: 0,
  }).ok, false);
  assert.equal(validateAdvisoryBody({
    advisory_id: 'A1',
    package: 'libz',
    ranges: [{ introduced: '1.10.0', fixed: '1.9.0' }],
    severity: 50,
    likelihood: 0,
    day: 0,
  }).ok, false);
  assert.equal(validateAdvisoryBody({
    advisory_id: 'A1',
    package: 'libz',
    ranges: [{ introduced: '1.9.0', fixed: '1.10.0' }],
    severity: 50,
    likelihood: 0,
    day: 0,
  }).ok, true);

  // Scan >30 packages allowed; duplicate package rejected
  const many = Array.from({ length: 45 }, (_, i) => ({ package: `pkg-${i}`, version: '1.0.0' }));
  assert.equal(validateScanBody({ day: 0, packages: many }).ok, true);
  assert.equal(validateScanBody({
    day: 0,
    packages: [{ package: 'pkg-0', version: '1.0.0' }, { package: 'pkg-0', version: '2.0.0' }],
  }).ok, false);

  // Changes require at least one of criticality / windows
  assert.equal(validateChangeBody({ day: 1 }).ok, false);
  assert.equal(validateChangeBody({ day: 1, criticality: 1 }).ok, true);
  assert.equal(validateChangeBody({ day: 1, windows: [6, 0] }).ok, true);

  // Plans slots 0..1000
  assert.equal(validatePlanBody({ day: 0, slots: 0 }).ok, true);
  assert.equal(validatePlanBody({ day: 0, slots: 1000 }).ok, true);
  assert.equal(validatePlanBody({ day: 0, slots: 1001 }).ok, false);

  // Tokens
  assert.equal(validateTokenBody({ day: 0, token: 't', role: 'feed' }).ok, true);
  assert.equal(validateTokenBody({ day: 0, token: 't', role: 'scanner' }).ok, true);
  assert.equal(validateTokenBody({ day: 0, token: 't', role: 'ops' }).ok, false);
  assert.equal(validateTokenBody({ day: 0, token: 't' }).ok, false);
  assert.equal(validateTokenBody({ day: 0, token: 't', role: 'feed', team_id: 't1' }).ok, false);

  // Exposures query
  assert.equal(validateExposuresQuery(new URLSearchParams('limit=500&after=d1/A1')).ok, true);
  assert.equal(validateExposuresQuery(new URLSearchParams('limit=501')).ok, false);
  assert.equal(validateExposuresQuery(new URLSearchParams('limit=-1')).ok, false);
  assert.equal(validateExposuresQuery(new URLSearchParams('after=d1/A1/extra')).ok, false);
  assert.equal(validateExposuresQuery(new URLSearchParams('after=d1/')).ok, false);
  assert.equal(validateExposuresQuery(new URLSearchParams('foo=bar')).ok, false);
  assert.equal(validateExposuresQuery(new URLSearchParams('limit=10&limit=20')).ok, false);

  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
});

test('HTTP layer rejects duplicate raw Idempotency-Key headers with 422', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exposure-s1-hdr-'));
  const app = createApp({ dbPath: path.join(dir, 'exposure.db') });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  try {
    await fetch(`http://127.0.0.1:${port}/_test/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        teams: [],
        deployments: [],
        feed_token: 'f',
        scanner_token: 's',
        ops_token: 'o',
      }),
    });

    const status = await new Promise((resolve, reject) => {
      const body = JSON.stringify({ package: 'libz', version: '1.0.0', day: 0 });
      const req = http.request({
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/releases',
        headers: [
          'Host', `127.0.0.1:${port}`,
          'Authorization', 'Bearer f',
          'Idempotency-Key', 'k1',
          'Idempotency-Key', 'k1',
          'Content-Type', 'application/json',
          'Content-Length', String(Buffer.byteLength(body)),
        ],
      }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end(body);
    });
    assert.equal(status, 422);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Stage 2 validation: ecosystems, equivalent range bounds, yanks, freezes, and ecosystem filter', () => {
  // Default ecosystem plain; explicit valid accepted; null/unknown rejected
  const rDefault = validateReleaseBody({ package: 'libz', version: '1.0.0', day: 0 });
  assert.equal(rDefault.ok, true);
  assert.equal(rDefault.value.ecosystem, 'plain');
  assert.equal(validateReleaseBody({ ecosystem: null, package: 'libz', version: '1.0.0', day: 0 }).ok, false);
  assert.equal(validateReleaseBody({ ecosystem: 'npm', package: 'libz', version: '1.0.0', day: 0 }).ok, false);

  // Ecosystem-specific version rules
  assert.equal(validateReleaseBody({ ecosystem: 'wren', package: 'libz', version: '1.0.0-alpha.1+build.01', day: 0 }).ok, true);
  assert.equal(validateReleaseBody({ ecosystem: 'wren', package: 'libz', version: '1.0.0-01', day: 0 }).ok, false);
  assert.equal(validateReleaseBody({ ecosystem: 'heron', package: 'libz', version: '1!2.0a1', day: 0 }).ok, true);
  assert.equal(validateReleaseBody({ ecosystem: 'heron', package: 'libz', version: '1.0a1.post1', day: 0 }).ok, false);
  assert.equal(validateReleaseBody({ ecosystem: 'crane', package: 'libz', version: '0:1.0~rc1+deb1', day: 0 }).ok, true);
  assert.equal(validateReleaseBody({ ecosystem: 'crane', package: 'libz', version: '1-2-3', day: 0 }).ok, false);

  // Equivalent versions in range introduced == fixed rejected
  assert.equal(validateAdvisoryBody({
    advisory_id: 'A-eq-heron',
    ecosystem: 'heron',
    package: 'libz',
    ranges: [{ introduced: '0!2.0.0', fixed: '2' }],
    severity: 50,
    likelihood: 100,
    day: 0,
  }).ok, false);
  assert.equal(validateAdvisoryBody({
    advisory_id: 'A-eq-crane',
    ecosystem: 'crane',
    package: 'libz',
    ranges: [{ introduced: '1.0', fixed: '1.0-0' }],
    severity: 50,
    likelihood: 100,
    day: 0,
  }).ok, false);
  assert.equal(validateAdvisoryBody({
    advisory_id: 'A-ok-crane',
    ecosystem: 'crane',
    package: 'libz',
    ranges: [{ introduced: '1.0~rc1', fixed: '1.0' }],
    severity: 50,
    likelihood: 100,
    day: 0,
  }).ok, true);

  // Scan allows same package name in different ecosystems, rejects same (ecosystem, package)
  assert.equal(validateScanBody({
    day: 0,
    packages: [
      { ecosystem: 'plain', package: 'libz', version: '1.0.0' },
      { ecosystem: 'heron', package: 'libz', version: '1.0' },
    ],
  }).ok, true);
  assert.equal(validateScanBody({
    day: 0,
    packages: [
      { package: 'libz', version: '1.0.0' },
      { ecosystem: 'plain', package: 'libz', version: '2.0.0' },
    ],
  }).ok, false);

  // Yanks
  assert.equal(validateYankBody({ package: 'libz', version: '1.0.0', day: 1 }).ok, true);
  assert.equal(validateYankBody({ ecosystem: 'wren', package: 'libz', version: '1.0.0+b1', day: 1 }).ok, true);
  assert.equal(validateYankBody({ ecosystem: 'unknown', package: 'libz', version: '1.0.0', day: 1 }).ok, false);

  // Freezes: day <= from <= until, huge BigInt allowed
  assert.equal(validateFreezeBody({ deployment_id: 'd1', from: 5n, until: 5n, day: 5n }).ok, true);
  assert.equal(validateFreezeBody({ deployment_id: 'd1', from: 0n, until: 10n ** 40n, day: 0n }).ok, true);
  assert.equal(validateFreezeBody({ deployment_id: 'd1', from: 4n, until: 6n, day: 5n }).ok, false);
  assert.equal(validateFreezeBody({ deployment_id: 'd1', from: 6n, until: 5n, day: 5n }).ok, false);

  // Exposures query ecosystem parameter
  assert.equal(validateExposuresQuery(new URLSearchParams('ecosystem=heron')).ok, true);
  assert.equal(validateExposuresQuery(new URLSearchParams('ecosystem=')).ok, false);
  assert.equal(validateExposuresQuery(new URLSearchParams('ecosystem=pip')).ok, false);
  assert.equal(validateExposuresQuery(new URLSearchParams('ecosystem=plain&ecosystem=wren')).ok, false);
});

test('Stage 3 validation: release requires, yank rejects requires, and as_of query params', () => {
  // Omitted and empty requires
  const r0 = validateReleaseBody({ ecosystem: 'wren', package: 'app', version: '1.0.0', day: 0 });
  assert.equal(r0.ok, true);
  assert.deepEqual(r0.value.requires, []);

  const rEmpty = validateReleaseBody({ ecosystem: 'wren', package: 'app', version: '1.0.0', day: 0, requires: [] });
  assert.equal(rEmpty.ok, true);
  assert.deepEqual(rEmpty.value.requires, []);

  // 10 requirements accepted, 11 rejected
  const tenReqs = Array.from({ length: 10 }, (_, i) => ({
    package: `dep-${i}`,
    range: { introduced: '1.0.0', fixed: '2.0.0' },
  }));
  assert.equal(
    validateReleaseBody({ ecosystem: 'wren', package: 'app', version: '1.0.0', day: 0, requires: tenReqs }).ok,
    true
  );
  const elevenReqs = [...tenReqs, { package: 'dep-10', range: { introduced: null, fixed: null } }];
  assert.equal(
    validateReleaseBody({ ecosystem: 'wren', package: 'app', version: '1.0.0', day: 0, requires: elevenReqs }).ok,
    false
  );

  // Open-ended null bounds accepted
  assert.equal(
    validateReleaseBody({
      ecosystem: 'wren',
      package: 'app',
      version: '1.0.0',
      day: 0,
      requires: [
        { package: 'liba', range: { introduced: null, fixed: '2.0.0' } },
        { package: 'libb', range: { introduced: '1.0.0', fixed: null } },
        { package: 'libc', range: { introduced: null, fixed: null } },
      ],
    }).ok,
    true
  );

  // Invalid requires shapes/values
  assert.equal(validateReleaseBody({ ecosystem: 'wren', package: 'app', version: '1.0.0', day: 0, requires: null }).ok, false);
  assert.equal(validateReleaseBody({ ecosystem: 'wren', package: 'app', version: '1.0.0', day: 0, requires: 'libz' }).ok, false);
  // Own package
  assert.equal(
    validateReleaseBody({
      ecosystem: 'wren',
      package: 'app',
      version: '1.0.0',
      day: 0,
      requires: [{ package: 'app', range: { introduced: '1.0.0', fixed: '2.0.0' } }],
    }).ok,
    false
  );
  // Duplicate package
  assert.equal(
    validateReleaseBody({
      ecosystem: 'wren',
      package: 'app',
      version: '1.0.0',
      day: 0,
      requires: [
        { package: 'libz', range: { introduced: '1.0.0', fixed: '2.0.0' } },
        { package: 'libz', range: { introduced: '2.0.0', fixed: '3.0.0' } },
      ],
    }).ok,
    false
  );
  // Extra field (ecosystem) on requirement item
  assert.equal(
    validateReleaseBody({
      ecosystem: 'wren',
      package: 'app',
      version: '1.0.0',
      day: 0,
      requires: [{ ecosystem: 'wren', package: 'libz', range: { introduced: '1.0.0', fixed: '2.0.0' } }],
    }).ok,
    false
  );
  // Bad package name
  assert.equal(
    validateReleaseBody({
      ecosystem: 'wren',
      package: 'app',
      version: '1.0.0',
      day: 0,
      requires: [{ package: 'Bad_Pkg', range: { introduced: '1.0.0', fixed: '2.0.0' } }],
    }).ok,
    false
  );
  // Bad range (equivalent bounds or introduced > fixed or wrong ecosystem version)
  assert.equal(
    validateReleaseBody({
      ecosystem: 'wren',
      package: 'app',
      version: '1.0.0',
      day: 0,
      requires: [{ package: 'libz', range: { introduced: '1.0.0', fixed: '1.0.0+b1' } }],
    }).ok,
    false
  );
  assert.equal(
    validateReleaseBody({
      ecosystem: 'plain',
      package: 'app',
      version: '1.0.0',
      day: 0,
      requires: [{ package: 'libz', range: { introduced: '1.0.0-alpha', fixed: '2.0.0' } }],
    }).ok,
    false
  );

  // Yank must reject requires
  assert.equal(
    validateYankBody({ ecosystem: 'wren', package: 'app', version: '1.0.0', day: 0, requires: [] }).ok,
    false
  );

  // as_of parsing and bounds (including BigInt > 2^53)
  const big = 9007199254740993001n;
  assert.deepEqual(parseAsOfParam('0', 0n, 10n), { ok: true, value: 0n });
  assert.deepEqual(parseAsOfParam('10', 5n, 10n), { ok: true, value: 10n });
  assert.deepEqual(parseAsOfParam(big.toString(), big - 1n, big), { ok: true, value: big });

  for (const bad of ['', '-1', '+1', '00', '01', '1.0', ' 1', '1 ', 'abc', '4', '11']) {
    assert.equal(parseAsOfParam(bad, 5n, 10n).ok, false, `expected bad as_of=${JSON.stringify(bad)}`);
  }

  // validateReadDaysQuery
  assert.deepEqual(validateReadDaysQuery(new URLSearchParams(''), { asOfFloor: 0n, highestDay: 10n }, false), { ok: true, value: { asOf: null, known: null } });
  assert.deepEqual(validateReadDaysQuery(new URLSearchParams('as_of=7'), { asOfFloor: 5n, highestDay: 10n }, false), { ok: true, value: { asOf: 7n, known: null } });
  assert.equal(validateReadDaysQuery(new URLSearchParams('as_of=7&as_of=7'), { asOfFloor: 0n, highestDay: 10n }, false).ok, false);
  assert.equal(validateReadDaysQuery(new URLSearchParams('foo=bar'), { asOfFloor: 0n, highestDay: 10n }, false).ok, false);
  assert.equal(validateReadDaysQuery(new URLSearchParams('as_of='), { asOfFloor: 0n, highestDay: 10n }, false).ok, false);

  // validateExposuresQuery with as_of
  const qOk = validateExposuresQuery(new URLSearchParams('limit=5&ecosystem=wren&as_of=7'), { asOfFloor: 5n, highestDay: 10n });
  assert.equal(qOk.ok, true);
  assert.equal(qOk.value.asOf, 7n);
  assert.equal(validateExposuresQuery(new URLSearchParams('as_of=4'), { asOfFloor: 5n, highestDay: 10n }).ok, false);
  assert.equal(validateExposuresQuery(new URLSearchParams('as_of=11'), { asOfFloor: 5n, highestDay: 10n }).ok, false);
  assert.equal(validateExposuresQuery(new URLSearchParams('as_of=5&as_of=6'), { asOfFloor: 5n, highestDay: 10n }).ok, false);
});



test('JSON integers of any size are exact, other numbers are not integers, whatever the path taken', () => {
  const texts = ['0', '7', '-1', '-0', '1.0', '1e2', '[1,2]', '{"a":{"b":[1,{"c":2}]},"s":"1.5","t":null,"u":true}',
    '{"a":9007199254740993}', '{"a":999999999999999}', '[ 1.5 ]', '{"a" : 12e1}', '{"id":"a:1.5","n":3}',
    '{"__proto__":5}', '{"a":1,"a":2}', '[01]', '{', '"x', ''];
  const shown = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `int ${x}` : typeof x === 'number' ? 'other' : x));
  const plainly = (text) => {
    try {
      return shown(JSON.parse(text, (_k, v, { source }) => (typeof v !== 'number' ? v
        : /^-?(0|[1-9][0-9]*)$/.test(source) ? BigInt(source) : Number.NaN)));
    } catch { return undefined; }
  };
  for (const text of texts) assert.equal(shown(parseJsonTextExact(text).value), plainly(text), text);
});
