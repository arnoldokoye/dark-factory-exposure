import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createApp } from '../src/server.js';
import { DASHBOARD_CSP } from '../src/dashboard.js';
import { EXPORT_FORMAT, STAGE1_EXPORT_FORMAT, hashCanonical } from '../src/store.js';
import { canonicalJson, sha256Hex } from '../src/validate.js';

function tmpDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exposure-s1-test-'));
  return { dir, dbPath: path.join(dir, 'exposure.db') };
}

async function startServer(dbPath, planFn) {
  const app = createApp({ dbPath, planFn });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  return {
    base,
    app,
    async req(method, urlPath, { token, key, body, rawBody, headers = {} } = {}) {
      const h = { ...headers };
      if (token !== undefined) h['Authorization'] = `Bearer ${token}`;
      if (key !== undefined) h['Idempotency-Key'] = key;
      let payload;
      if (rawBody !== undefined) {
        payload = rawBody;
      } else if (body !== undefined) {
        h['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
      }
      const res = await fetch(`${base}${urlPath}`, { method, headers: h, body: payload });
      const text = await res.text();
      let json = null;
      if (text.length > 0) {
        try { json = JSON.parse(text); } catch { json = text; }
      }
      return { status: res.status, json, text };
    },
    close: () => app.close(),
  };
}

const BASE_RESET = {
  teams: [
    { team_id: 't1', token: 'tok-t1' },
    { team_id: 't2', token: 'tok-t2' },
  ],
  deployments: [
    { deployment_id: 'd1', team_id: 't1', criticality: 3, windows: [3, 0] },
    { deployment_id: 'd1-a', team_id: 't1', criticality: 2, windows: [1, 4] },
    { deployment_id: 'd2', team_id: 't2', criticality: 5, windows: [2] },
  ],
  feed_token: 'tok-feed',
  scanner_token: 'tok-scan',
  ops_token: 'tok-ops',
};

test('pre-reset health, auth 401, and export/import roundtrip', async () => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  try {
    const h = await srv.req('GET', '/health');
    assert.equal(h.status, 200);

    const s = await srv.req('GET', '/summary', { token: 'tok-ops' });
    assert.equal(s.status, 401);
    assert.equal(s.json.error.code, 'unauthenticated');

    const exp = await srv.req('GET', '/_test/export');
    assert.equal(exp.status, 200);
    assert.equal(exp.json.reset, null);
    assert.deepEqual(exp.json.log, []);

    const imp = await srv.req('POST', '/_test/import', { body: exp.json });
    assert.equal(imp.status, 204);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reset validation rejects invalid payloads without mutating state', async () => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  try {
    let r = await srv.req('POST', '/_test/reset', { body: BASE_RESET });
    assert.equal(r.status, 204);

    // Duplicate token across team and feed
    const dupTok = structuredClone(BASE_RESET);
    dupTok.teams[0].token = 'tok-feed';
    r = await srv.req('POST', '/_test/reset', { body: dupTok });
    assert.equal(r.status, 422);
    assert.equal(r.json.error.code, 'validation_failed');

    // Unknown team on deployment
    const badTeam = structuredClone(BASE_RESET);
    badTeam.deployments[0].team_id = 'no-such-team';
    r = await srv.req('POST', '/_test/reset', { body: badTeam });
    assert.equal(r.status, 422);

    // Extra field
    const extra = { ...BASE_RESET, extra: 1 };
    r = await srv.req('POST', '/_test/reset', { body: extra });
    assert.equal(r.status, 422);

    // Boolean criticality / duplicate windows / unsafe int
    const badCrit = structuredClone(BASE_RESET);
    badCrit.deployments[0].criticality = true;
    r = await srv.req('POST', '/_test/reset', { body: badCrit });
    assert.equal(r.status, 422);

    const dupWin = structuredClone(BASE_RESET);
    dupWin.deployments[0].windows = [1, 1];
    r = await srv.req('POST', '/_test/reset', { body: dupWin });
    assert.equal(r.status, 422);

    // Original state still intact and windows order preserved
    const d1 = await srv.req('GET', '/deployments/d1', { token: 'tok-t1' });
    assert.equal(d1.status, 200);
    assert.deepEqual(d1.json.deployment.windows, [3, 0]);
    assert.equal(d1.json.deployment.last_scan_day, null);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('strict check order (§4) and D1 idempotency key consumption rules', async () => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  try {
    await srv.req('POST', '/_test/reset', { body: BASE_RESET });

    // 401 before 403/404/422; does not consume key
    let r = await srv.req('POST', '/deployments/nope/scans', {
      token: 'bad-token',
      key: 'k-shared',
      rawBody: '{bad json',
    });
    assert.equal(r.status, 401);

    // 403 before 404/422; does not consume key
    r = await srv.req('POST', '/deployments/nope/scans', {
      token: 'tok-feed',
      key: 'k-shared',
      rawBody: '{bad json',
    });
    assert.equal(r.status, 403);

    // 404 path before 422 body & missing key
    r = await srv.req('POST', '/deployments/nope/scans', {
      token: 'tok-scan',
      rawBody: '{bad json',
    });
    assert.equal(r.status, 404);

    // 422 body does not consume key
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'k-rel-1',
      body: { package: 'libz', version: '01.0.0', day: 5 },
    });
    assert.equal(r.status, 422);

    // Same key k-rel-1 now succeeds on valid request!
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'k-rel-1',
      body: { package: 'libz', version: '1.0.0', day: 5 },
    });
    assert.equal(r.status, 201);

    // 422 body check runs BEFORE repeated key check!
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'k-rel-1',
      body: { package: 'libz', version: '1.0.0', day: 5, bogus: true },
    });
    assert.equal(r.status, 422);

    // Repeated key with different body returns 409 idempotency_key_reuse BEFORE stale_time (day 0 < 5)
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'k-rel-1',
      body: { package: 'libz', version: '1.1.0', day: 0 },
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'idempotency_key_reuse');

    // Advance highestDay to 10
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'k-rel-2',
      body: { package: 'libz', version: '1.2.0', day: 10 },
    });
    assert.equal(r.status, 201);

    // Replay of k-rel-1 (day 5 < 10) still returns 201!
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'k-rel-1',
      body: { day: 5, version: '1.0.0', package: 'libz' }, // different key order
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.release.version, '1.0.0');

    // stale_time runs BEFORE domain 409 (already_released) and IS stored under key
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'k-stale',
      body: { package: 'libz', version: '1.0.0', day: 2 },
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'stale_time');

    // Retrying k-stale replays stale_time; different body returns idempotency_key_reuse
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'k-stale',
      body: { package: 'libz', version: '1.0.0', day: 2 },
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'stale_time');

    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'k-stale',
      body: { package: 'libz', version: '2.0.0', day: 11 },
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'idempotency_key_reuse');

    // Refused domain 409 with higher day does NOT raise highestDay!
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'k-dup-high',
      body: { package: 'libz', version: '1.0.0', day: 50 },
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'already_released');

    const sum = await srv.req('GET', '/summary', { token: 'tok-ops' });
    assert.equal(sum.json.day, 10);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('token rotation, visibility, and key continuity (§5)', async () => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  try {
    await srv.req('POST', '/_test/reset', { body: BASE_RESET });

    // Team t1 sees d1 (200) and gets 404 (not 403) on t2's d2
    let r = await srv.req('GET', '/deployments/d2', { token: 'tok-t1' });
    assert.equal(r.status, 404);

    // POST /tokens validation
    r = await srv.req('POST', '/tokens', {
      token: 'tok-ops',
      key: 't-bad-1',
      body: { role: 'ops', token: 'new-ops', day: 1 },
    });
    assert.equal(r.status, 422);

    r = await srv.req('POST', '/tokens', {
      token: 'tok-ops',
      key: 't-bad-2',
      body: { role: 'feed', team_id: null, token: 'new-feed', day: 1 },
    });
    assert.equal(r.status, 422);

    // Unknown team_id -> 404 BEFORE token_taken -> 409
    r = await srv.req('POST', '/tokens', {
      token: 'tok-ops',
      key: 't-unk',
      body: { team_id: 'no-team', token: 'tok-feed', day: 1 },
    });
    assert.equal(r.status, 404);
    assert.equal(r.json.error.code, 'not_found');

    // Feed publishes release with key f-k1
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'f-k1',
      body: { package: 'libz', version: '1.0.0', day: 2 },
    });
    assert.equal(r.status, 201);

    // Rotate feed token
    r = await srv.req('POST', '/tokens', {
      token: 'tok-ops',
      key: 't-rot-1',
      body: { role: 'feed', token: 'tok-feed-v2', day: 3 },
    });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { token: { role: 'feed', day: 3 } });

    // Old feed token is 401
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'f-k2',
      body: { package: 'libz', version: '1.1.0', day: 3 },
    });
    assert.equal(r.status, 401);

    // Old feed token cannot be reused by team t1 -> 409 token_taken
    r = await srv.req('POST', '/tokens', {
      token: 'tok-ops',
      key: 't-reuse-old',
      body: { team_id: 't1', token: 'tok-feed', day: 3 },
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'token_taken');

    // New feed token keeps old key f-k1 (replays 201 even though day 2 < 3)
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed-v2',
      key: 'f-k1',
      body: { package: 'libz', version: '1.0.0', day: 2 },
    });
    assert.equal(r.status, 201);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('exposures lifecycle, pagination pair ordering, changes, plans, and summary (§8-§11)', async () => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  try {
    await srv.req('POST', '/_test/reset', { body: BASE_RESET });

    for (const [i, [pkg, ver]] of [
      ['libz', '1.0.0'],
      ['libz', '1.1.0'],
      ['libz', '1.2.0'],
      ['alpha', '1.9.0'],
      ['alpha', '1.10.0'],
    ].entries()) {
      const r = await srv.req('POST', '/releases', {
        token: 'tok-feed',
        key: `rel-${i}`,
        body: { package: pkg, version: ver, day: 0 },
      });
      assert.equal(r.status, 201);
    }

    // Advisory A1 (severity 90 -> +7), A2 (severity 75 -> +30), A3 (severity 0 -> +180)
    await srv.req('POST', '/advisories', {
      token: 'tok-feed',
      key: 'adv-1',
      body: {
        advisory_id: 'Z1',
        package: 'libz',
        ranges: [{ introduced: '1.0.0', fixed: '1.2.0' }],
        severity: 90,
        likelihood: 200,
        day: 1,
      },
    });
    await srv.req('POST', '/advisories', {
      token: 'tok-feed',
      key: 'adv-2',
      body: {
        advisory_id: 'A1',
        package: 'alpha',
        ranges: [{ introduced: null, fixed: '1.10.0' }],
        severity: 75,
        likelihood: 100,
        day: 1,
      },
    });

    // Scan d1 and d1-a on day 2
    let scan = await srv.req('POST', '/deployments/d1/scans', {
      token: 'tok-scan',
      key: 'sc-1',
      body: {
        day: 2,
        packages: [
          { package: 'libz', version: '1.0.0' },
          { package: 'alpha', version: '1.9.0' },
        ],
      },
    });
    assert.equal(scan.status, 200);
    // Packages sorted lexicographically
    assert.deepEqual(scan.json.deployment.packages.map((p) => p.package), ['alpha', 'libz']);

    await srv.req('POST', '/deployments/d1-a/scans', {
      token: 'tok-scan',
      key: 'sc-2',
      body: { day: 2, packages: [{ package: 'alpha', version: '1.9.0' }] },
    });

    // Version-to-version move while still exposed keeps opened_day=2, fix_by=9, updates version=1.1.0
    await srv.req('POST', '/deployments/d1/scans', {
      token: 'tok-scan',
      key: 'sc-3',
      body: {
        day: 5,
        packages: [
          { package: 'libz', version: '1.1.0' },
          { package: 'alpha', version: '1.9.0' },
        ],
      },
    });

    // Pair-wise pagination test: d1/Z1 comes BEFORE d1-a/A1 even though 'd1/Z1' > 'd1-a/A1' as strings!
    const allPages = [];
    let after = null;
    while (true) {
      const qs = after ? `?limit=1&after=${encodeURIComponent(after)}` : '?limit=1';
      const page = await srv.req('GET', `/exposures${qs}`, { token: 'tok-ops' });
      assert.equal(page.status, 200);
      allPages.push(...page.json.exposures);
      if (!page.json.has_more) break;
      const last = page.json.exposures.at(-1);
      after = `${last.deployment_id}/${last.advisory_id}`;
    }
    assert.deepEqual(
      allPages.map((e) => `${e.deployment_id}/${e.advisory_id}`),
      ['d1/A1', 'd1/Z1', 'd1-a/A1']
    );
    assert.equal(allPages[1].version, '1.1.0');
    assert.equal(allPages[1].opened_day, 2);
    assert.equal(allPages[1].fix_by, 9);

    // GET /exposures validates limit/after (422) before deployment_id existence (404)
    let badQ = await srv.req('GET', '/exposures?deployment_id=nonexistent&limit=0', { token: 'tok-ops' });
    assert.equal(badQ.status, 422);
    badQ = await srv.req('GET', '/exposures?deployment_id=nonexistent&after=bad', { token: 'tok-ops' });
    assert.equal(badQ.status, 422);
    badQ = await srv.req('GET', '/exposures?deployment_id=nonexistent', { token: 'tok-ops' });
    assert.equal(badQ.status, 404);

    // Exploit Z1 on day 10 (now d1/Z1 is ALSO overdue: 10 > 9!)
    let ex = await srv.req('POST', '/advisories/Z1/exploited', {
      token: 'tok-feed',
      key: 'exp-1',
      body: { day: 10 },
    });
    assert.equal(ex.status, 200);
    assert.equal(ex.json.advisory.exploited_day, 10);

    // Change d1 criticality 3 -> 5 on day 10: fix_by unchanged, summary uses new criticality!
    let ch = await srv.req('POST', '/deployments/d1/changes', {
      token: 'tok-ops',
      key: 'chg-1',
      body: { day: 10, criticality: 5 },
    });
    assert.equal(ch.status, 200);
    assert.equal(ch.json.deployment.criticality, 5);
    assert.deepEqual(ch.json.deployment.windows, [3, 0]);

    const sum = await srv.req('GET', '/summary', { token: 'tok-ops' });
    assert.equal(sum.status, 200);
    // d1/Z1: crit 5 * sev 90 * 10 (exploited) * 5 (overdue 10>9) = 22500
    // d1/A1: crit 5 * sev 75 * 1 * 1 = 375
    // d1-a/A1: crit 2 * sev 75 * 1 * 1 = 150
    assert.deepEqual(sum.json, {
      day: 10,
      open_exposures: 3,
      overdue: 1,
      exploited_open: 1,
      risk: 22500 + 375 + 150,
    });

    // POST /plans on day 10 (10 mod 7 = 3 -> d1 window!) does NOT mutate d1 packages
    let pl = await srv.req('POST', '/plans', {
      token: 'tok-ops',
      key: 'pl-10',
      body: { day: 10, slots: 2 },
    });
    assert.equal(pl.status, 201);
    assert.equal(pl.json.plan.upgrades.length, 2);

    const d1AfterPlan = await srv.req('GET', '/deployments/d1', { token: 'tok-ops' });
    assert.deepEqual(d1AfterPlan.json.deployment.packages, [
      { ecosystem: 'plain', package: 'alpha', version: '1.9.0' },
      { ecosystem: 'plain', package: 'libz', version: '1.1.0' },
    ]);

    // Second plan for same day -> 409 already_planned
    pl = await srv.req('POST', '/plans', {
      token: 'tok-ops',
      key: 'pl-10-dup',
      body: { day: 10, slots: 2 },
    });
    assert.equal(pl.status, 409);
    assert.equal(pl.json.error.code, 'already_planned');

    // Close d1/Z1 by scanning 1.2.0 on day 11, then reopen by scanning 1.0.0 on day 12
    await srv.req('POST', '/deployments/d1/scans', {
      token: 'tok-scan',
      key: 'sc-close',
      body: { day: 11, packages: [{ package: 'libz', version: '1.2.0' }] },
    });
    await srv.req('POST', '/deployments/d1/scans', {
      token: 'tok-scan',
      key: 'sc-reopen',
      body: { day: 12, packages: [{ package: 'libz', version: '1.0.0' }] },
    });
    const expsD1 = await srv.req('GET', '/exposures?deployment_id=d1', { token: 'tok-ops' });
    assert.equal(expsD1.json.exposures.length, 1);
    assert.equal(expsD1.json.exposures[0].opened_day, 12);
    assert.equal(expsD1.json.exposures[0].fix_by, 19);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('50 concurrent identical requests, restart recovery, and export/import fidelity (§2, §12, §13)', async () => {
  const { dir, dbPath } = tmpDb();
  let srv = await startServer(dbPath);
  let exported;
  try {
    await srv.req('POST', '/_test/reset', { body: BASE_RESET });

    // 50 concurrent identical POST /releases
    const responses = await Promise.all(
      Array.from({ length: 50 }, () =>
        srv.req('POST', '/releases', {
          token: 'tok-feed',
          key: 'conc-rel-1',
          body: { package: 'libz', version: '1.0.0', day: 3 },
        })
      )
    );
    for (const r of responses) {
      assert.equal(r.status, 201);
      assert.deepEqual(r.json, { release: { ecosystem: 'plain', package: 'libz', version: '1.0.0', day: 3 } });
    }

    // 50 concurrent POST /plans on day 3 with distinct keys -> 1x 201, 49x 409 already_planned
    const planRes = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        srv.req('POST', '/plans', {
          token: 'tok-ops',
          key: `conc-plan-${i}`,
          body: { day: 3, slots: 5 },
        })
      )
    );
    const created = planRes.filter((r) => r.status === 201);
    const conflicts = planRes.filter((r) => r.status === 409 && r.json.error.code === 'already_planned');
    assert.equal(created.length, 1);
    assert.equal(conflicts.length, 49);

    // Export full state
    const exp = await srv.req('GET', '/_test/export');
    assert.equal(exp.status, 200);
    exported = exp.json;

    // Close and restart on same SQLite DB
    await srv.close();
    srv = await startServer(dbPath);

    // Verify recovery
    const replay = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'conc-rel-1',
      body: { package: 'libz', version: '1.0.0', day: 3 },
    });
    assert.equal(replay.status, 201);

    // Reset to a different state, reject tampered import without changing state, then import valid export
    await srv.req('POST', '/_test/reset', {
      body: {
        teams: [],
        deployments: [],
        feed_token: 'other-f',
        scanner_token: 'other-s',
        ops_token: 'other-o',
      },
    });

    const tampered = structuredClone(exported);
    tampered.log[0].status = 200;
    const badImp = await srv.req('POST', '/_test/import', { body: tampered });
    assert.equal(badImp.status, 422);

    const extraField = { ...exported, extra: 1 };
    const badImp2 = await srv.req('POST', '/_test/import', { body: extraField });
    assert.equal(badImp2.status, 422);

    // Still on 'other-o' reset
    const checkOther = await srv.req('GET', '/summary', { token: 'other-o' });
    assert.equal(checkOther.status, 200);

    // Valid import restores original state + idempotency
    const goodImp = await srv.req('POST', '/_test/import', { body: exported });
    assert.equal(goodImp.status, 204);

    const afterImp = await srv.req('GET', '/summary', { token: 'tok-ops' });
    assert.equal(afterImp.status, 200);
    assert.equal(afterImp.json.day, 3);

    const replayAfterImp = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'conc-rel-1',
      body: { package: 'libz', version: '1.0.0', day: 3 },
    });
    assert.equal(replayAfterImp.status, 201);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('makePlan receives plans Map(day -> {day, slots}) preserved across restart and export/import', async () => {
  const { dir, dbPath } = tmpDb();
  const seen = [];
  const spyPlan = (input) => {
    seen.push(new Map(input.plans));
    return [];
  };
  let srv = await startServer(dbPath, spyPlan);
  try {
    await srv.req('POST', '/_test/reset', { body: BASE_RESET });
    assert.equal((await srv.req('POST', '/plans', { token: 'tok-ops', key: 'p0', body: { day: 0, slots: 7 } })).status, 201);
    assert.equal((await srv.req('POST', '/plans', { token: 'tok-ops', key: 'p1', body: { day: 1, slots: 3 } })).status, 201);

    assert.equal(seen[0].size, 0);
    assert.deepEqual(seen[1].get(0), { day: 0, slots: 7 });

    const exp = await srv.req('GET', '/_test/export');
    assert.equal(exp.status, 200);

    // Restart from SQLite log
    await srv.close();
    srv = await startServer(dbPath, spyPlan);
    assert.equal((await srv.req('POST', '/plans', { token: 'tok-ops', key: 'p2', body: { day: 2, slots: 5 } })).status, 201);
    assert.deepEqual(seen[2].get(0), { day: 0, slots: 7 });
    assert.deepEqual(seen[2].get(1), { day: 1, slots: 3 });

    // Reset + import earlier export (which had days 0 and 1 only)
    await srv.req('POST', '/_test/reset', { body: BASE_RESET });
    assert.equal((await srv.req('POST', '/_test/import', { body: exp.json })).status, 204);
    assert.equal((await srv.req('POST', '/plans', { token: 'tok-ops', key: 'p2-imp', body: { day: 2, slots: 9 } })).status, 201);
    assert.equal(seen[3].size, 2);
    assert.deepEqual(seen[3].get(0), { day: 0, slots: 7 });
    assert.deepEqual(seen[3].get(1), { day: 1, slots: 3 });
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('exact arbitrary-precision days across fix_by, plans, summary, restart, and export/import (Finding #2)', async () => {
  const { dir, dbPath } = tmpDb();
  let srv = await startServer(dbPath);
  try {
    await srv.req('POST', '/_test/reset', { body: BASE_RESET });

    const openDay = '9007199254740989';
    const expectedFixBy = '9007199254741019';
    const overdueDay = '9007199254741020'; // 9007199254741020 % 7 === 4 -> d1-a window [1, 4]
    const hugeDay = '1000000000000000000000000000000000000000'; // 10^39

    assert.equal((await srv.req('POST', '/releases', {
      token: 'tok-feed', key: 'r1', rawBody: '{"package":"libz","version":"1.0.0","day":0}',
    })).status, 201);
    assert.equal((await srv.req('POST', '/releases', {
      token: 'tok-feed', key: 'r2', rawBody: '{"package":"libz","version":"1.1.0","day":0}',
    })).status, 201);
    assert.equal((await srv.req('POST', '/advisories', {
      token: 'tok-feed', key: 'a1',
      rawBody: `{"advisory_id":"A70","package":"libz","ranges":[{"introduced":"1.0.0","fixed":"1.1.0"}],"severity":70,"likelihood":100,"day":${openDay}}`,
    })).status, 201);
    assert.equal((await srv.req('POST', '/deployments/d1-a/scans', {
      token: 'tok-scan', key: 's1',
      rawBody: `{"day":${openDay},"packages":[{"package":"libz","version":"1.0.0"}]}`,
    })).status, 200);

    // Raw text check: exact JSON integer without IEEE-754 rounding!
    const expRes = await srv.req('GET', '/exposures?deployment_id=d1-a', { token: 'tok-ops' });
    assert.equal(expRes.status, 200);
    assert.match(expRes.text, new RegExp(`"opened_day":${openDay}`));
    assert.match(expRes.text, new RegExp(`"fix_by":${expectedFixBy}`));
    assert.match(expRes.text, /"overdue":false/);

    // Plan on overdueDay (9007199254741020 % 7 === 4 -> d1-a window!)
    const planRes = await srv.req('POST', '/plans', {
      token: 'tok-ops', key: 'pl-big',
      rawBody: `{"day":${overdueDay},"slots":1}`,
    });
    assert.equal(planRes.status, 201);
    assert.match(planRes.text, new RegExp(`"day":${overdueDay}`));
    assert.deepEqual(planRes.json.plan.upgrades, [
      { deployment_id: 'd1-a', ecosystem: 'plain', package: 'libz', version: '1.1.0' },
    ]);

    // Summary shows overdue=1 and exact risk = crit 2 * sev 70 * overdue 5 = 700
    const sumRes = await srv.req('GET', '/summary', { token: 'tok-ops' });
    assert.equal(sumRes.status, 200);
    assert.match(sumRes.text, new RegExp(`"day":${overdueDay}`));
    assert.equal(sumRes.json.overdue, 1);
    assert.equal(sumRes.json.risk, 700);

    // Even 10^39 works losslessly
    const hugeRel = await srv.req('POST', '/releases', {
      token: 'tok-feed', key: 'r-huge',
      rawBody: `{"package":"libz","version":"2.0.0","day":${hugeDay}}`,
    });
    assert.equal(hugeRel.status, 201);
    assert.match(hugeRel.text, new RegExp(`"day":${hugeDay}`));

    // Export, restart, and import preserve exact BigInt values
    const exported = await srv.req('GET', '/_test/export');
    assert.equal(exported.status, 200);
    assert.match(exported.text, new RegExp(hugeDay));

    await srv.close();
    srv = await startServer(dbPath);
    const afterRestart = await srv.req('GET', '/exposures?deployment_id=d1-a', { token: 'tok-ops' });
    assert.match(afterRestart.text, new RegExp(`"fix_by":${expectedFixBy}`));
    assert.match(afterRestart.text, /"overdue":true/);

    await srv.req('POST', '/_test/reset', { body: BASE_RESET });
    const imp = await srv.req('POST', '/_test/import', { rawBody: exported.text });
    assert.equal(imp.status, 204);
    const afterImport = await srv.req('GET', '/summary', { token: 'tok-ops' });
    assert.match(afterImport.text, new RegExp(`"day":${hugeDay}`));
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('routing preserves literal and percent-encoded dot-segment IDs . and .. (Finding #3)', async () => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  const { port } = srv.app.server.address();
  const rawReq = (method, rawPath, headers = {}, bodyStr = null) =>
    new Promise((resolve, reject) => {
      const http = globalThis.__httpMod;
      const req = http.request({ host: '127.0.0.1', port, method, path: rawPath, headers }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, json: text ? JSON.parse(text) : null });
        });
      });
      req.on('error', reject);
      if (bodyStr !== null) req.write(bodyStr);
      req.end();
    });
  globalThis.__httpMod = await import('node:http');
  try {
    const dotReset = {
      teams: [{ team_id: '.', token: 'tok-dot' }],
      deployments: [
        { deployment_id: '.', team_id: '.', criticality: 3, windows: [0] },
        { deployment_id: '..', team_id: '.', criticality: 4, windows: [1] },
      ],
      feed_token: 'tok-f',
      scanner_token: 'tok-s',
      ops_token: 'tok-o',
    };
    assert.equal((await srv.req('POST', '/_test/reset', { body: dotReset })).status, 204);
    assert.equal((await srv.req('POST', '/releases', {
      token: 'tok-f', key: 'r1', body: { package: 'libz', version: '1.0.0', day: 0 },
    })).status, 201);

    for (const id of ['.', '..']) {
      assert.equal((await srv.req('POST', '/advisories', {
        token: 'tok-f',
        key: `adv-${id}`,
        body: {
          advisory_id: id,
          package: 'libz',
          ranges: [{ introduced: '1.0.0', fixed: null }],
          severity: 50,
          likelihood: 100,
          day: 0,
        },
      })).status, 201);
    }

    for (const [seg, id] of [['.', '.'], ['%2E', '.'], ['..', '..'], ['%2E%2E', '..']]) {
      const gd = await rawReq('GET', `/deployments/${seg}`, { Authorization: 'Bearer tok-o' });
      assert.equal(gd.status, 200, `GET /deployments/${seg}`);
      assert.equal(gd.json.deployment.deployment_id, id);

      const ga = await rawReq('GET', `/advisories/${seg}`, { Authorization: 'Bearer tok-o' });
      assert.equal(ga.status, 200, `GET /advisories/${seg}`);
      assert.equal(ga.json.advisory.advisory_id, id);

      const scBody = JSON.stringify({ day: 1, packages: [{ package: 'libz', version: '1.0.0' }] });
      const sc = await rawReq('POST', `/deployments/${seg}/scans`, {
        Authorization: 'Bearer tok-s',
        'Idempotency-Key': `sc-${seg}`,
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(scBody)),
      }, scBody);
      assert.equal(sc.status, 200, `POST /deployments/${seg}/scans`);
      assert.equal(sc.json.deployment.deployment_id, id);
    }
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('invalid UTF-8 body is rejected with 422 and leaves state and keys unchanged (Finding #4)', async () => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  try {
    await srv.req('POST', '/_test/reset', { body: BASE_RESET });
    const badUtf8 = Buffer.concat([
      Buffer.from('{"role":"feed","token":"tok-'),
      Buffer.from([0x80, 0xff]),
      Buffer.from('","day":1}'),
    ]);
    const r = await srv.req('POST', '/tokens', {
      token: 'tok-ops',
      key: 'utf8-key',
      rawBody: badUtf8,
    });
    assert.equal(r.status, 422);
    assert.equal(r.json.error.code, 'validation_failed');

    // Original feed token still works and utf8-key was NOT consumed
    const rel = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'ok-after-bad-utf8',
      body: { package: 'libz', version: '1.0.0', day: 1 },
    });
    assert.equal(rel.status, 201);

    const rot = await srv.req('POST', '/tokens', {
      token: 'tok-ops',
      key: 'utf8-key',
      body: { role: 'feed', token: 'tok-feed-new', day: 1 },
    });
    assert.equal(rot.status, 200);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Stage 2 ecosystems, equivalent versions, scan spelling updates, and omitted-vs-plain idempotency', async () => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  try {
    await srv.req('POST', '/_test/reset', { body: BASE_RESET });

    // Omitting ecosystem vs explicit "plain" are distinct bodies for §12 idempotency (Ruling 2)
    let r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'rel-plain-1',
      body: { package: 'libz', version: '1.0.0', day: 0 },
    });
    assert.equal(r.status, 201);
    assert.deepEqual(r.json, { release: { ecosystem: 'plain', package: 'libz', version: '1.0.0', day: 0 } });

    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'rel-plain-1',
      body: { ecosystem: 'plain', package: 'libz', version: '1.0.0', day: 0 },
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'idempotency_key_reuse');

    // Same package name across different ecosystems works independently
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'rel-heron-1',
      body: { ecosystem: 'heron', package: 'libz', version: '2.0', day: 0 },
    });
    assert.equal(r.status, 201);

    // Equivalent heron version ("0!2.0.0" == "2.0") rejected as already_released
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'rel-heron-dup',
      body: { ecosystem: 'heron', package: 'libz', version: '0!2.0.0', day: 0 },
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'already_released');

    // Equivalent wren build metadata ("1.0.0+b1" == "1.0.0+b2")
    assert.equal((await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'rel-wren-1',
      body: { ecosystem: 'wren', package: 'libz', version: '1.0.0+b1', day: 0 },
    })).status, 201);
    r = await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'rel-wren-dup',
      body: { ecosystem: 'wren', package: 'libz', version: '1.0.0+b2', day: 0 },
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'already_released');

    // Crane release and advisory
    assert.equal((await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'rel-crane-1',
      body: { ecosystem: 'crane', package: 'libz', version: '1.0-0', day: 0 },
    })).status, 201);
    assert.equal((await srv.req('POST', '/releases', {
      token: 'tok-feed',
      key: 'rel-heron-2',
      body: { ecosystem: 'heron', package: 'libz', version: '2.1', day: 0 },
    })).status, 201);

    assert.equal((await srv.req('POST', '/advisories', {
      token: 'tok-feed',
      key: 'adv-heron',
      body: {
        advisory_id: 'ADV-H',
        ecosystem: 'heron',
        package: 'libz',
        ranges: [{ introduced: '2', fixed: '2.1' }],
        severity: 80,
        likelihood: 200,
        day: 1,
      },
    })).status, 201);

    // Scan with equivalent spelling "0!2.0.0" (released as "2.0") + multiple ecosystems sorted by (ecosystem, package)
    let sc = await srv.req('POST', '/deployments/d1/scans', {
      token: 'tok-scan',
      key: 'sc-1',
      body: {
        day: 1,
        packages: [
          { ecosystem: 'wren', package: 'libz', version: '1.0.0+b9' },
          { ecosystem: 'plain', package: 'libz', version: '1.0.0' },
          { ecosystem: 'heron', package: 'libz', version: '0!2.0.0' },
          { ecosystem: 'crane', package: 'libz', version: '0:1.00' },
        ],
      },
    });
    assert.equal(sc.status, 200);
    assert.deepEqual(sc.json.deployment.packages, [
      { ecosystem: 'crane', package: 'libz', version: '0:1.00' },
      { ecosystem: 'heron', package: 'libz', version: '0!2.0.0' },
      { ecosystem: 'plain', package: 'libz', version: '1.0.0' },
      { ecosystem: 'wren', package: 'libz', version: '1.0.0+b9' },
    ]);

    // Exposure uses scanned spelling and opened_day=1, fix_by=31
    let exps = await srv.req('GET', '/exposures?deployment_id=d1', { token: 'tok-ops' });
    assert.equal(exps.status, 200);
    assert.equal(exps.json.exposures.length, 1);
    assert.equal(exps.json.exposures[0].ecosystem, 'heron');
    assert.equal(exps.json.exposures[0].version, '0!2.0.0');
    assert.equal(exps.json.exposures[0].opened_day, 1);
    assert.equal(exps.json.exposures[0].fix_by, 31);

    // Rescan on day 5 with equivalent spelling "2" updates version spelling WITHOUT resetting opened_day/fix_by
    sc = await srv.req('POST', '/deployments/d1/scans', {
      token: 'tok-scan',
      key: 'sc-2',
      body: {
        day: 5,
        packages: [{ ecosystem: 'heron', package: 'libz', version: '2' }],
      },
    });
    assert.equal(sc.status, 200);
    exps = await srv.req('GET', '/exposures?deployment_id=d1', { token: 'tok-ops' });
    assert.equal(exps.json.exposures[0].version, '2');
    assert.equal(exps.json.exposures[0].opened_day, 1);
    assert.equal(exps.json.exposures[0].fix_by, 31);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Stage 2 yanks, freezes (incl. Ruling 1 404 replay & Finding #2 huge freezes), shared slots, and ecosystem filter', async () => {
  const { dir, dbPath } = tmpDb();
  let srv = await startServer(dbPath);
  try {
    const reset = {
      teams: [
        { team_id: 't1', token: 'tok-t1' },
        { team_id: 't2', token: 'tok-t2' },
      ],
      deployments: [
        { deployment_id: 'd1', team_id: 't1', criticality: 4, windows: [0, 1, 2, 3, 4, 5, 6] },
        { deployment_id: 'd2', team_id: 't1', criticality: 4, windows: [0, 1, 2, 3, 4, 5, 6] },
        { deployment_id: 'd3', team_id: 't2', criticality: 4, windows: [0, 1, 2, 3, 4, 5, 6] },
      ],
      feed_token: 'tok-feed',
      scanner_token: 'tok-scan',
      ops_token: 'tok-ops',
    };
    await srv.req('POST', '/_test/reset', { body: reset });

    // Releases: heron libz 1.0, 1.1 (will be yanked), 1.2; plain libz 1.0.0, 1.1.0
    for (const [key, body] of [
      ['r1', { ecosystem: 'heron', package: 'libz', version: '1.0', day: 0 }],
      ['r2', { ecosystem: 'heron', package: 'libz', version: '1.1', day: 0 }],
      ['r3', { ecosystem: 'heron', package: 'libz', version: '1.2', day: 0 }],
      ['r4', { ecosystem: 'plain', package: 'libz', version: '1.0.0', day: 0 }],
      ['r5', { ecosystem: 'plain', package: 'libz', version: '1.1.0', day: 0 }],
    ]) {
      assert.equal((await srv.req('POST', '/releases', { token: 'tok-feed', key, body })).status, 201);
    }

    // Yank role check: ops -> 403
    assert.equal((await srv.req('POST', '/yanks', {
      token: 'tok-ops', key: 'y-forb', body: { ecosystem: 'heron', package: 'libz', version: '1.1', day: 0 },
    })).status, 403);

    // Yank unknown release -> 409 unknown_release
    let y = await srv.req('POST', '/yanks', {
      token: 'tok-feed', key: 'y-unk', body: { ecosystem: 'heron', package: 'libz', version: '9.9', day: 0 },
    });
    assert.equal(y.status, 409);
    assert.equal(y.json.error.code, 'unknown_release');

    // Yank using equivalent spelling "0!1.1.0" -> 200 with RELEASED text "1.1"
    y = await srv.req('POST', '/yanks', {
      token: 'tok-feed', key: 'y-1', body: { ecosystem: 'heron', package: 'libz', version: '0!1.1.0', day: 0 },
    });
    assert.equal(y.status, 200);
    assert.deepEqual(y.json, { yank: { ecosystem: 'heron', package: 'libz', version: '1.1', day: 0 } });

    // Re-yanking -> 409 already_yanked
    y = await srv.req('POST', '/yanks', {
      token: 'tok-feed', key: 'y-2', body: { ecosystem: 'heron', package: 'libz', version: '1.1', day: 0 },
    });
    assert.equal(y.status, 409);
    assert.equal(y.json.error.code, 'already_yanked');

    // Re-releasing yanked version -> 409 already_released
    const reRel = await srv.req('POST', '/releases', {
      token: 'tok-feed', key: 'r-yanked-again', body: { ecosystem: 'heron', package: 'libz', version: '1.1', day: 0 },
    });
    assert.equal(reRel.status, 409);
    assert.equal(reRel.json.error.code, 'already_released');

    // Scanning a yanked version still succeeds (200)
    assert.equal((await srv.req('POST', '/deployments/d1/scans', {
      token: 'tok-scan', key: 'sc-yank', body: { day: 0, packages: [{ ecosystem: 'heron', package: 'libz', version: '1.1' }] },
    })).status, 200);

    // Advisories for heron libz (< 1.1) and plain libz (< 1.1.0)
    assert.equal((await srv.req('POST', '/advisories', {
      token: 'tok-feed', key: 'a-h',
      body: {
        advisory_id: 'AH', ecosystem: 'heron', package: 'libz',
        ranges: [{ introduced: '1.0', fixed: '1.1' }], severity: 90, likelihood: 500, day: 0,
      },
    })).status, 201);
    assert.equal((await srv.req('POST', '/advisories', {
      token: 'tok-feed', key: 'a-p',
      body: {
        advisory_id: 'AP', ecosystem: 'plain', package: 'libz',
        ranges: [{ introduced: '1.0.0', fixed: '1.1.0' }], severity: 50, likelihood: 100, day: 0,
      },
    })).status, 201);

    // Scan d1, d2, d3 with heron 1.0 + plain 1.0.0
    for (const depId of ['d1', 'd2', 'd3']) {
      assert.equal((await srv.req('POST', `/deployments/${depId}/scans`, {
        token: 'tok-scan', key: `sc-${depId}`,
        body: {
          day: 0,
          packages: [
            { ecosystem: 'heron', package: 'libz', version: '1.0' },
            { ecosystem: 'plain', package: 'libz', version: '1.0.0' },
          ],
        },
      })).status, 200);
    }

    // Exposures ecosystem filter + pagination + empty ecosystem 422 (Ruling 3)
    assert.equal((await srv.req('GET', '/exposures?ecosystem=', { token: 'tok-ops' })).status, 422);
    const heronExps = await srv.req('GET', '/exposures?ecosystem=heron&limit=2', { token: 'tok-ops' });
    assert.equal(heronExps.status, 200);
    assert.equal(heronExps.json.exposures.length, 2);
    assert.equal(heronExps.json.has_more, true);
    assert.ok(heronExps.json.exposures.every((e) => e.ecosystem === 'heron'));

    const heronPage2 = await srv.req('GET', '/exposures?ecosystem=heron&limit=2&after=d2/AH', { token: 'tok-ops' });
    assert.equal(heronPage2.status, 200);
    assert.equal(heronPage2.json.exposures.length, 1);
    assert.equal(heronPage2.json.has_more, false);
    assert.equal(heronPage2.json.exposures[0].deployment_id, 'd3');

    // Freezes role checks: feed/scanner -> 403; team on other team's deployment -> 404 (stored & replayed, Ruling 1)
    assert.equal((await srv.req('POST', '/freezes', {
      token: 'tok-feed', key: 'fr-forb', body: { deployment_id: 'd1', from: 0, until: 5, day: 0 },
    })).status, 403);

    const otherTeamFreeze = await srv.req('POST', '/freezes', {
      token: 'tok-t1', key: 'fr-404', body: { deployment_id: 'd3', from: 0, until: 5, day: 0 },
    });
    assert.equal(otherTeamFreeze.status, 404);
    // Reusing key with different body returns 409 idempotency_key_reuse (proving 404 was stored!)
    const reuseAfter404 = await srv.req('POST', '/freezes', {
      token: 'tok-t1', key: 'fr-404', body: { deployment_id: 'd1', from: 0, until: 5, day: 0 },
    });
    assert.equal(reuseAfter404.status, 409);
    assert.equal(reuseAfter404.json.error.code, 'idempotency_key_reuse');

    // Finding #2: day=0 with huge freezes:
    // - Freeze d3 from 0 to 10^40 (active today!)
    // - Freeze d2 from 10^40 to 10^40+5 (far future, NOT active today!)
    const hugeEnd = '10000000000000000000000000000000000000000';
    const hugeEndPlus5 = '10000000000000000000000000000000000000005';
    assert.equal((await srv.req('POST', '/freezes', {
      token: 'tok-t2', key: 'fr-d3-huge',
      rawBody: `{"deployment_id":"d3","from":0,"until":${hugeEnd},"day":0}`,
    })).status, 201);
    assert.equal((await srv.req('POST', '/freezes', {
      token: 'tok-t1', key: 'fr-d2-far',
      rawBody: `{"deployment_id":"d2","from":${hugeEnd},"until":${hugeEndPlus5},"day":0}`,
    })).status, 201);

    // Plan on day 0 with slots=1:
    // - d3 is frozen (0..10^40) -> skipped!
    // - d1 and d2 are NOT frozen -> BOTH upgrade heron libz to 1.2 (NOT yanked 1.1!) sharing 1 slot!
    const plan0 = await srv.req('POST', '/plans', {
      token: 'tok-ops', key: 'pl-0', body: { day: 0, slots: 1 },
    });
    assert.equal(plan0.status, 201);
    assert.deepEqual(plan0.json.plan.upgrades, [
      { deployment_id: 'd1', ecosystem: 'heron', package: 'libz', version: '1.2' },
      { deployment_id: 'd2', ecosystem: 'heron', package: 'libz', version: '1.2' },
    ]);

    // Restart and verify yanks + freezes persist!
    await srv.close();
    srv = await startServer(dbPath);
    const plan1 = await srv.req('POST', '/plans', {
      token: 'tok-ops', key: 'pl-1', body: { day: 1, slots: 1 },
    });
    assert.equal(plan1.status, 201);
    // d3 still frozen on day 1; d1 and d2 still upgrade heron libz -> 1.2 (1.1 still yanked)
    assert.deepEqual(plan1.json.plan.upgrades, [
      { deployment_id: 'd1', ecosystem: 'heron', package: 'libz', version: '1.2' },
      { deployment_id: 'd2', ecosystem: 'heron', package: 'libz', version: '1.2' },
    ]);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Stage 2 imports Stage-1 export, replays Stage-1 responses verbatim, and round-trips mixed Stage-2 export (Finding #3)', async () => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  try {
    // Build a genuine Stage-1 export (format exposure-stage-1-export, v1, omitted ecosystem, 3-field plan upgrades)
    const relBody = { package: 'libz', version: '1.0.0', day: 0 };
    const rel2Body = { package: 'libz', version: '1.1.0', day: 0 };
    const advBody = {
      advisory_id: 'A1',
      package: 'libz',
      ranges: [{ introduced: '1.0.0', fixed: '1.1.0' }],
      severity: 90,
      likelihood: 500,
      day: 1,
    };
    const scanBody = { day: 1, packages: [{ package: 'libz', version: '1.0.0' }] };
    const planBody = { day: 3, slots: 1 }; // 3 % 7 === 3 -> d1 window
    const s1Upgrades = [{ deployment_id: 'd1', package: 'libz', version: '1.1.0' }];

    const s1Payload = {
      format: STAGE1_EXPORT_FORMAT,
      version: 1,
      reset: BASE_RESET,
      log: [
        {
          caller: 'feed',
          key: 's1-r1',
          path: '/releases',
          bodyHash: sha256Hex(canonicalJson(relBody)),
          status: 201,
          response: { release: { package: 'libz', version: '1.0.0', day: 0 } },
          event: { type: 'release', body: relBody },
        },
        {
          caller: 'feed',
          key: 's1-r2',
          path: '/releases',
          bodyHash: sha256Hex(canonicalJson(rel2Body)),
          status: 201,
          response: { release: { package: 'libz', version: '1.1.0', day: 0 } },
          event: { type: 'release', body: rel2Body },
        },
        {
          caller: 'feed',
          key: 's1-a1',
          path: '/advisories',
          bodyHash: sha256Hex(canonicalJson(advBody)),
          status: 201,
          response: {
            advisory: {
              advisory_id: 'A1',
              package: 'libz',
              ranges: advBody.ranges,
              severity: 90,
              likelihood: 500,
              published_day: 1,
              exploited_day: null,
            },
          },
          event: { type: 'advisory', body: advBody },
        },
        {
          caller: 'scanner',
          key: 's1-sc1',
          path: '/deployments/d1/scans',
          bodyHash: sha256Hex(canonicalJson(scanBody)),
          status: 200,
          response: {
            deployment: {
              deployment_id: 'd1',
              team_id: 't1',
              criticality: 3,
              windows: [3, 0],
              packages: [{ package: 'libz', version: '1.0.0' }],
              last_scan_day: 1,
            },
          },
          event: { type: 'scan', deployment_id: 'd1', body: scanBody },
        },
        {
          caller: 'ops',
          key: 's1-pl3',
          path: '/plans',
          bodyHash: sha256Hex(canonicalJson(planBody)),
          status: 201,
          response: { plan: { day: 3, slots: 1, upgrades: s1Upgrades } },
          event: { type: 'plan', body: planBody, upgrades: s1Upgrades },
        },
      ],
    };
    const s1Doc = { ...s1Payload, digest: hashCanonical(s1Payload) };

    // Import Stage-1 export
    const imp1 = await srv.req('POST', '/_test/import', { body: s1Doc });
    assert.equal(imp1.status, 204);

    // Retry old Stage-1 release and plan: must replay verbatim WITHOUT adding ecosystem!
    const retryRel = await srv.req('POST', '/releases', { token: 'tok-feed', key: 's1-r1', body: relBody });
    assert.equal(retryRel.status, 201);
    assert.deepEqual(retryRel.json, { release: { package: 'libz', version: '1.0.0', day: 0 } });

    const retryPlan = await srv.req('POST', '/plans', { token: 'tok-ops', key: 's1-pl3', body: planBody });
    assert.equal(retryPlan.status, 201);
    assert.deepEqual(retryPlan.json, { plan: { day: 3, slots: 1, upgrades: s1Upgrades } });

    // Current reads include ecosystem: 'plain'
    const exps = await srv.req('GET', '/exposures', { token: 'tok-ops' });
    assert.equal(exps.status, 200);
    assert.equal(exps.json.exposures.length, 1);
    assert.equal(exps.json.exposures[0].ecosystem, 'plain');

    // Add Stage-2 writes (heron release + freeze + Stage-2 plan on day 7)
    assert.equal((await srv.req('POST', '/releases', {
      token: 'tok-feed', key: 's2-h1', body: { ecosystem: 'heron', package: 'hpkg', version: '1.0', day: 4 },
    })).status, 201);
    assert.equal((await srv.req('POST', '/freezes', {
      token: 'tok-ops', key: 's2-f1', body: { deployment_id: 'd1', from: 5, until: 6, day: 4 },
    })).status, 201);
    const plan7 = await srv.req('POST', '/plans', {
      token: 'tok-ops', key: 's2-pl7', body: { day: 7, slots: 1 },
    });
    assert.equal(plan7.status, 201);
    assert.deepEqual(plan7.json.plan.upgrades, [
      { deployment_id: 'd1', ecosystem: 'plain', package: 'libz', version: '1.1.0' },
    ]);

    // Export as Stage-2 (contains mixed Stage-1 and Stage-2 entries) and re-import into fresh state
    const exp2 = await srv.req('GET', '/_test/export');
    assert.equal(exp2.status, 200);
    assert.equal(exp2.json.format, EXPORT_FORMAT);

    await srv.req('POST', '/_test/reset', {
      body: { teams: [], deployments: [], feed_token: 'xf', scanner_token: 'xs', ops_token: 'xo' },
    });
    const imp2 = await srv.req('POST', '/_test/import', { body: exp2.json });
    assert.equal(imp2.status, 204);

    // Old Stage-1 retry STILL replays verbatim after Stage-2 re-export & re-import!
    const retryAfterMixed = await srv.req('POST', '/releases', { token: 'tok-feed', key: 's1-r1', body: relBody });
    assert.equal(retryAfterMixed.status, 201);
    assert.deepEqual(retryAfterMixed.json, { release: { package: 'libz', version: '1.0.0', day: 0 } });
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Stage 2 dashboard serves strict-CSP self-contained HTML with valid JS and required testids (Finding #4)', async () => {
  const { dir, dbPath } = tmpDb();
  const srv = await startServer(dbPath);
  try {
    const res = await fetch(`${srv.base}/dashboard`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/html/i);
    assert.equal(res.headers.get('content-security-policy'), DASHBOARD_CSP);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

    const html = await res.text();
    // No external hosts or data: URIs
    assert.equal(/https?:\/\//i.test(html), false, 'dashboard must not contain external URLs');
    assert.equal(/data:/i.test(html), false, 'dashboard must not contain data: URIs');

    // All static testids present
    for (const id of [
      'dashboard-token',
      'dashboard-open',
      'dashboard-refresh',
      'dashboard-error',
      'summary-day',
      'summary-open-exposures',
      'summary-overdue',
      'summary-exploited-open',
      'summary-risk',
      'exposures-ecosystem',
      'exposures',
    ]) {
      assert.ok(html.includes(`data-testid="${id}"`), `missing data-testid="${id}"`);
    }

    // Inline script parses cleanly as valid JS
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'missing inline script');
    new vm.Script(scriptMatch[1]);

    // Non-GET -> 405
    const postDash = await fetch(`${srv.base}/dashboard`, { method: 'POST' });
    assert.equal(postDash.status, 405);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('server.js starts cleanly when launched via a symlinked entrypoint (Finding #1)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exposure-s2-sym-'));
  const dataDir = path.join(dir, 'data');
  const serverPath = fileURLToPath(new URL('../src/server.js', import.meta.url));
  const linkPath = path.join(dir, 'server-link.js');
  fs.symlinkSync(serverPath, linkPath);

  // Pick a free ephemeral port
  const http = await import('node:http');
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));

  const child = spawn(process.execPath, [linkPath], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir },
    stdio: 'ignore',
  });

  try {
    let ok = false;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) break;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        if (res.status === 200) {
          const json = await res.json();
          assert.deepEqual(json, { status: 'ok' });
          ok = true;
          break;
        }
      } catch {
        // retry until listening
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(ok, true, 'symlinked server.js failed to listen and answer GET /health');
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

