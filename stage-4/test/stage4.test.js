import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server.js';
import { hashCanonical } from '../src/store.js';

const RESET = {
  teams: [{ team_id: 't1', token: 'team1' }, { team_id: 't2', token: 'team2' }],
  deployments: [
    { deployment_id: 'd1', team_id: 't1', criticality: 2, windows: [0, 1, 2, 3, 4, 5, 6] },
    { deployment_id: 'd2', team_id: 't2', criticality: 3, windows: [0, 1, 2, 3, 4, 5, 6] },
  ],
  feed_token: 'feed', scanner_token: 'scanner', ops_token: 'ops',
};

async function service(t, { reset = RESET } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exposure-s4-'));
  const dbPath = path.join(dir, 'exposure.db');
  let app;
  let base;
  let keys = 0;
  const start = async () => {
    app = createApp({ dbPath });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${app.server.address().port}`;
  };
  const send = async (method, url, token, body, key) => {
    const headers = { Authorization: `Bearer ${token}` };
    if (method === 'POST') headers['Idempotency-Key'] = key ?? `k${keys += 1}`;
    const res = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  await start();
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const s = {
    post: (url, token, body, key) => send('POST', url, token, body, key),
    get: (url, token = 'ops') => send('GET', url, token),
    async ok(url, token, body) {
      const answer = await send('POST', url, token, body);
      assert.ok(answer.status < 300, `${url} ${JSON.stringify(body)}: ${JSON.stringify(answer)}`);
      return answer.body;
    },
    async refused(url, token, body, status, code) {
      const answer = await send('POST', url, token, body);
      assert.deepEqual([answer.status, answer.body.error?.code], [status, code], `${url} ${JSON.stringify(body)}`);
    },
    release: (version, day = 0, name = 'x') => s.ok('/releases', 'feed', { package: name, version, day }),
    advisory: (id, day, more = {}) => s.ok('/advisories', 'feed', {
      advisory_id: id, package: 'x', ranges: [{ introduced: null, fixed: '1.2.0' }], severity: 50, likelihood: 100, day, ...more }),
    scan: (id, day, running) => s.ok(`/deployments/${id}/scans`, 'scanner', {
      day, packages: Object.entries(running).map(([name, version]) => ({ package: name, version })) }),
    async rows(query = '') { return (await s.get(`/exposures${query}`)).body.exposures; },
    async summary(query = '') { return (await s.get(`/summary${query}`)).body; },
    restart: async () => { await app.close(); await start(); },
    export: async () => (await fetch(`${base}/_test/export`)).json(),
    import: async (doc) => (await fetch(`${base}/_test/import`, { method: 'POST', body: JSON.stringify(doc) })).status,
  };
  assert.equal((await fetch(`${base}/_test/reset`, { method: 'POST', body: JSON.stringify(reset) })).status, 204);
  return s;
}

const tick = (s, day) => s.release(`9.0.${day}`, day, 'clock');

test('an amendment opens, closes and moves fix-by days from its moment on', async (t) => {
  const s = await service(t);
  for (const v of ['1.0.0', '1.2.0', '1.3.0']) await s.release(v);
  await s.scan('d1', 2, { x: '1.0.0' });
  await s.scan('d2', 2, { x: '1.2.0' });
  const made = await s.advisory('A', 5);
  assert.equal(made.advisory.amended_day, null);
  assert.equal(made.advisory.withdrawn_day, null);
  await s.refused('/advisories/A/amendments', 'feed', { day: 12 }, 422, 'validation_failed');
  await s.refused('/advisories/A/amendments', 'feed', { day: 12, severity: null }, 422, 'validation_failed');
  await s.refused('/advisories/A/amendments', 'feed', { day: 12, severity: 101 }, 422, 'validation_failed');
  await s.refused('/advisories/A/amendments', 'feed', { day: 12, severity: 10, likelihood: 1 }, 422, 'validation_failed');
  await s.refused('/advisories/A/amendments', 'feed', { day: 12, ranges: [] }, 422, 'validation_failed');
  await s.refused('/advisories/none/amendments', 'feed', { day: 12, severity: 10 }, 404, 'not_found');
  await s.refused('/advisories/A/amendments', 'ops', { day: 12, severity: 10 }, 403, 'forbidden');
  const wider = [{ introduced: null, fixed: '1.3.0' }];
  const { advisory } = await s.ok('/advisories/A/amendments', 'feed', { day: 12, ranges: wider, severity: 95 });
  assert.deepEqual([advisory.ranges, advisory.severity, advisory.amended_day], [wider, 95, 12]);
  assert.deepEqual((await s.get('/advisories/A')).body.advisory, advisory);
  const brief = (rows) => rows.map((r) => [r.deployment_id, r.opened_day, r.fix_by, r.overdue]);
  assert.deepEqual(brief(await s.rows()), [['d1', 5, 12, false], ['d2', 12, 19, false]]);
  assert.deepEqual(brief(await s.rows('?as_of=11')), [['d1', 5, 95, false]]);
  await s.refused('/advisories/A/amendments', 'feed', { day: 11, severity: 10 }, 409, 'stale_time');
  await s.ok('/advisories/A/amendments', 'feed', { day: 13, ranges: [{ introduced: '1.2.0', fixed: null }] });
  assert.deepEqual(brief(await s.rows()), [['d2', 12, 19, false]], 'severity stays amended');
  assert.deepEqual(brief(await s.rows('?as_of=12')).length, 2);
});

test('a withdrawn advisory exposes nothing from then on and takes no more news', async (t) => {
  const s = await service(t);
  await s.release('1.0.0');
  await s.scan('d1', 1, { x: '1.0.0' });
  await s.advisory('A', 5);
  await s.refused('/advisories/A/withdrawal', 'feed', { day: 7, severity: 1 }, 422, 'validation_failed');
  const { advisory } = await s.ok('/advisories/A/withdrawal', 'feed', { day: 7 });
  assert.equal(advisory.withdrawn_day, 7);
  assert.deepEqual(await s.rows(), []);
  assert.equal((await s.rows('?as_of=6')).length, 1);
  assert.equal((await s.summary('?as_of=6')).open_exposures, 1);
  for (const [action, body] of [['withdrawal', {}], ['amendments', { severity: 3 }], ['exploited', {}], ['exploited', { since: 0 }]]) {
    await s.refused(`/advisories/A/${action}`, 'feed', { day: 8, ...body }, 409, 'withdrawn');
  }
  await s.scan('d2', 8, { x: '1.0.0' });
  assert.deepEqual(await s.rows(), []);
  assert.deepEqual((await s.post('/plans', 'ops', { day: 8, slots: 0 })).body.plan.upgrades, []);
});

test('a flag may say since when', async (t) => {
  const s = await service(t);
  await s.release('1.0.0');
  await s.scan('d1', 1, { x: '1.0.0' });
  await s.advisory('A', 20);
  for (const since of [31, -1, null, '24', 1.5]) {
    await s.refused('/advisories/A/exploited', 'feed', { day: 30, since }, 422, 'validation_failed');
  }
  await s.refused('/advisories/A/exploited', 'feed', { day: 30, since: 19 }, 409, 'before_publication');
  await tick(s, 30);
  assert.equal((await s.ok('/advisories/A/exploited', 'feed', { day: 30, since: 24 })).advisory.exploited_day, 24);
  await s.refused('/advisories/A/exploited', 'feed', { day: 30, since: 19 }, 409, 'already_exploited');
  const on = async (query) => (await s.rows(query))[0].exploited;
  assert.deepEqual([await on('?as_of=23'), await on('?as_of=24'), await on('')], [false, true, true]);
  assert.deepEqual([await on('?as_of=24&known=29'), await on('?as_of=24&known=30')], [false, true]);
  assert.equal((await s.summary('?as_of=24&known=29')).risk, 100);
  assert.equal((await s.summary('?as_of=24')).risk, 1000);
});

test('a late scan changes the days up to the next scan, and nothing else', async (t) => {
  const s = await service(t);
  await s.release('1.0.0');
  await s.release('1.2.0');
  await s.advisory('A', 1);
  await s.scan('d1', 3, { x: '1.0.0' });
  await s.ok('/deployments/d1/changes', 'ops', { day: 8, criticality: 5 });
  await s.scan('d1', 10, { x: '1.0.0' });
  await tick(s, 20);
  await s.refused('/deployments/d1/scans', 'scanner', { day: 5, packages: [] }, 409, 'stale_time');
  await s.refused('/releases', 'feed', { package: 'y', version: '1.0.0', day: 19 }, 409, 'stale_time');
  const { deployment } = await s.scan('d1', 6, { x: '1.2.0' });
  assert.deepEqual([deployment.packages[0].version, deployment.last_scan_day, deployment.criticality], ['1.0.0', 10, 5]);
  assert.deepEqual((await s.get('/deployments/d1')).body.deployment, deployment);
  const past = (await s.get('/deployments/d1?as_of=7')).body.deployment;
  assert.deepEqual([past.packages[0].version, past.last_scan_day, past.criticality], ['1.2.0', 6, 2]);
  assert.equal((await s.get('/deployments/d1?as_of=9')).body.deployment.criticality, 5);
  const opened = async (query) => (await s.rows(query)).map((r) => r.opened_day);
  assert.deepEqual(await opened(''), [10]);
  assert.deepEqual([await opened('?as_of=5'), await opened('?as_of=6'), await opened('?as_of=9')], [[3], [], []]);
  assert.deepEqual([await opened('?as_of=7&known=19'), await opened('?as_of=7&known=20')], [[3], []]);
  assert.deepEqual(await opened('?as_of=10&known=19'), [3]);
  // a second late scan of the same day counts for that day; one of the last day becomes the last
  // (between the two the exposure had ended, so it opens again that day)
  await s.scan('d1', 6, { x: '1.0.0' });
  assert.deepEqual([await opened('?as_of=5'), await opened('')], [[3], [6]]);
  assert.equal((await s.scan('d1', 10, {})).deployment.packages.length, 0);
  assert.deepEqual(await s.rows(), []);
  for (const query of ['?known=20', '?as_of=7&known=6', '?as_of=7&known=21', '?as_of=7&known=07', '?as_of=7&known=', '?as_of=7&known=8&known=8']) {
    for (const url of ['/exposures', '/summary']) assert.equal((await s.get(url + query)).status, 422, url + query);
  }
  assert.equal((await s.get('/deployments/d1?as_of=7&known=8')).status, 422);
  assert.equal((await s.get('/exposures?as_of=7&known=8', 'team2')).status, 200);
});

test('an accepted exposure weighs nothing until the acceptance ends', async (t) => {
  const s = await service(t);
  await s.release('1.0.0');
  await s.release('1.2.0');
  await s.advisory('A', 0, { severity: 95 });
  await s.scan('d1', 0, { x: '1.0.0' });
  const body = { deployment_id: 'd1', advisory_id: 'A', until: 40, day: 12 };
  await s.refused('/acceptances', 'team1', { ...body, until: 11 }, 422, 'validation_failed');
  await s.refused('/acceptances', 'team1', { ...body, from: 12 }, 422, 'validation_failed');
  await s.refused('/acceptances', 'feed', body, 403, 'forbidden');
  await s.refused('/acceptances', 'team2', body, 404, 'not_found');
  await s.refused('/acceptances', 'ops', { ...body, deployment_id: 'none' }, 404, 'not_found');
  await s.refused('/acceptances', 'ops', { ...body, deployment_id: 'd2' }, 409, 'not_exposed');
  await s.refused('/acceptances', 'ops', { ...body, advisory_id: 'none' }, 409, 'not_exposed');
  const first = await s.post('/acceptances', 'team1', body, 'same');
  assert.deepEqual([first.status, first.body], [201, { acceptance: { deployment_id: 'd1', advisory_id: 'A', from: 12, until: 40 } }]);
  assert.deepEqual(await s.post('/acceptances', 'team1', body, 'same'), first);
  await s.ok('/acceptances', 'ops', { ...body, until: 15 });
  const [row] = await s.rows();
  assert.deepEqual([row.accepted_until, row.overdue, row.fix_by], [40, false, 7]);
  assert.deepEqual(await s.summary(), { day: 12, open_exposures: 1, overdue: 0, exploited_open: 0, risk: 0 });
  const [before] = await s.rows('?as_of=11');
  assert.deepEqual([before.accepted_until, before.overdue], [null, true]);
  assert.deepEqual((await s.post('/plans', 'ops', { day: 12, slots: 0 })).status, 201);
  await tick(s, 41);
  const [after] = await s.rows();
  assert.deepEqual([after.accepted_until, after.overdue], [null, true]);
  assert.equal((await s.summary()).risk, 2 * 95 * 5);
  assert.equal((await s.post('/plans', 'ops', { day: 41, slots: 1 })).body.plan.upgrades.length, 1);
});

/** The documents of older services, made from this one's log. */
function older(doc, stage, floor) {
  const { digest: _, known_floor: __, as_of_floor: asOf, ...rest } = doc;
  const made = { ...rest, format: `exposure-stage-${stage}-export`, ...(stage === 3 ? { as_of_floor: floor ?? asOf } : {}) };
  return { ...made, digest: hashCanonical(made) };
}

test('after a stage 3 import the days before it take no late scan and no known', async (t) => {
  const s = await service(t);
  await s.release('1.0.0');
  await s.scan('d1', 10, { x: '1.0.0' });
  await s.advisory('A', 12);
  await tick(s, 20);
  const doc = older(await s.export(), 3);
  const check = async () => {
    await s.refused('/deployments/d1/scans', 'scanner', { day: 19, packages: [] }, 409, 'stale_time');
    assert.equal((await s.get('/exposures?as_of=15&known=19')).status, 422);
    assert.equal((await s.rows('?as_of=15&known=20')).length, 1);
    assert.equal((await s.rows('?as_of=15')).length, 1);
  };
  assert.equal(await s.import(doc), 204);
  await check();
  await s.restart();
  await check();
  await tick(s, 22);
  await s.scan('d1', 20, {});
  assert.deepEqual([(await s.rows('?as_of=20')).length, (await s.rows('?as_of=20&known=21')).length], [0, 1]);
  const own = await s.export();
  assert.equal(own.format, 'exposure-stage-4-export');
  assert.equal(await s.import(older(own, 3)), 422, 'an older service took no late scan');
  assert.equal(await s.import(own), 204);
  assert.deepEqual(await s.export(), own);
  await check();
  assert.equal((await s.rows('?as_of=20&known=21')).length, 1);
});

// A plain reading of the specification: every answer from the list of accepted requests.
function naive(requests, asOf, known) {
  let end = requests.findIndex(({ body }) => body.day > known);
  if (end < 0) end = requests.length;
  const facts = requests.slice(0, end).map((r, seq) => ({ ...r, seq }))
    .filter(({ body }) => body.day <= asOf).sort((a, b) => a.body.day - b.body.day || a.seq - b.seq);
  // a flag of a later day tells of earlier ones
  const flags = requests.slice(0, end).filter(({ kind }) => kind === 'exploited');
  const running = {};
  const advisories = {};
  const opened = {};
  for (const { kind, id, body } of facts) {
    if (kind === 'scan') running[id] = Object.fromEntries(body.packages.map((p) => [p.package, p.version]));
    if (kind === 'advisory') advisories[body.advisory_id] = { ...body };
    if (kind === 'amendments') Object.assign(advisories[id], body);
    if (kind === 'withdrawal') delete advisories[id];
    for (const dep of ['d1', 'd2']) for (const adv of ['A', 'B', 'C']) {
      const v = running[dep]?.[advisories[adv]?.package];
      const holds = v !== undefined && advisories[adv].ranges.some(({ introduced: i, fixed: f }) => (i === null || v >= i) && (f === null || v < f));
      if (!holds) delete opened[`${dep}/${adv}`];
      else opened[`${dep}/${adv}`] ??= body.day;
    }
  }
  return Object.keys(opened).sort().map((pair) => {
    const [dep, adv] = pair.split('/');
    const { package: name, severity } = advisories[adv];
    const flag = flags.find(({ id }) => id === adv);
    const until = Math.max(...facts.filter(({ kind, body }) => kind === 'acceptance' && body.deployment_id === dep
      && body.advisory_id === adv && body.until >= asOf).map(({ body }) => body.until));
    const fixBy = opened[pair] + (severity >= 90 ? 7 : severity >= 70 ? 30 : severity >= 40 ? 90 : 180);
    return {
      pair, version: running[dep][name], opened_day: opened[pair], fix_by: fixBy,
      exploited: flag !== undefined && (flag.body.since ?? flag.body.day) <= asOf,
      overdue: asOf > fixBy && until < 0, accepted_until: until < 0 ? null : until, severity, dep,
    };
  });
}

test('random histories: every day as known on every day is what a plain reading gives', async (t) => {
  let seed = 20;
  const rnd = (n) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const versions = ['1.0.0', '1.1.0', '1.2.0', '1.3.0'];
  let rowsSeen = 0;
  let late = 0;
  for (let round = 0; round < 12; round += 1) {
    const s = await service(t);
    for (const name of ['x', 'y']) for (const v of versions) await s.release(v, 0, name);
    const accepted = [];
    let day = 0;
    const range = () => {
      const from = rnd(3);
      return [{ introduced: from ? versions[from] : null, fixed: rnd(4) ? versions[from + 1 + rnd(3 - from)] : null }];
    };
    for (let i = 0; i < 60; i += 1) {
      if (rnd(3) === 0) day += 1 + rnd(4);
      const adv = 'ABC'[rnd(3)];
      const dep = `d${1 + rnd(2)}`;
      const kind = ['scan', 'scan', 'scan', 'scan', 'advisory', 'advisory', 'amendments', 'amendments', 'withdrawal', 'exploited', 'acceptance', 'acceptance'][rnd(12)];
      if (kind === 'withdrawal' && rnd(3)) continue;
      const request = {
        scan: () => {
          const on = Math.max(0, rnd(2) ? day : day - rnd(17));
          return [`/deployments/${dep}/scans`, 'scanner', dep, { day: on, packages: ['x', 'y'].filter(() => rnd(4)).map((name) => ({ package: name, version: versions[rnd(4)] })) }];
        },
        advisory: () => ['/advisories', 'feed', null, { advisory_id: adv, package: rnd(2) ? 'x' : 'y', ranges: range(), severity: rnd(101), likelihood: 0, day }],
        amendments: () => [`/advisories/${adv}/amendments`, 'feed', adv, { day, ...(rnd(2) ? { ranges: range() } : { severity: rnd(101) }) }],
        withdrawal: () => [`/advisories/${adv}/withdrawal`, 'feed', adv, { day }],
        exploited: () => [`/advisories/${adv}/exploited`, 'feed', adv, { day, ...(rnd(2) ? { since: rnd(day + 1) } : {}) }],
        acceptance: () => ['/acceptances', 'ops', null, { deployment_id: dep, advisory_id: adv, until: day + rnd(12), day }],
      }[kind];
      const [url, token, id, body] = request();
      const { status } = await s.post(url, token, body);
      assert.ok(status < 500 && status !== 422, `${url} ${status}`);
      if (status >= 300) continue;
      if (accepted.some((r) => r.body.day > body.day)) late += 1;
      accepted.push({ kind, id, body });
    }
    const highest = Math.max(...accepted.map(({ body }) => body.day));
    if (round % 3 === 0) await s.restart();
    const check = async (asOf, known, query) => {
      const want = naive(accepted, asOf, known);
      const got = await s.rows(query);
      rowsSeen += got.length;
      assert.deepEqual(
        got.map((r) => ({ pair: `${r.deployment_id}/${r.advisory_id}`, version: r.version, opened_day: r.opened_day, fix_by: r.fix_by, exploited: r.exploited, overdue: r.overdue, accepted_until: r.accepted_until })),
        want.map(({ severity: _, dep: __, ...row }) => row), `round ${round} ${query}`);
      const risk = want.reduce((sum, r) => sum + (r.accepted_until !== null ? 0
        : (r.dep === 'd1' ? 2 : 3) * r.severity * (r.exploited ? 10 : 1) * (r.overdue ? 5 : 1)), 0);
      assert.deepEqual(await s.summary(query), {
        day: asOf, open_exposures: want.length, overdue: want.filter((r) => r.overdue).length,
        exploited_open: want.filter((r) => r.exploited).length, risk });
    };
    await check(highest, highest, '');
    const doc = await s.export();
    if (round % 3 === 1) {
      await s.restart();
      assert.deepEqual(await s.export(), doc, 'the digest is the same after a restart');
      assert.equal(await s.import({ ...doc, log: doc.log.slice(1) }), 422);
      assert.equal(await s.import(doc), 204);
      assert.deepEqual(await s.export(), doc);
    }
    for (let asOf = 0; asOf <= highest; asOf += 1) {
      await check(asOf, highest, `?as_of=${asOf}`);
      for (let known = asOf; known <= highest; known += 1 + rnd(5)) await check(asOf, known, `?as_of=${asOf}&known=${known}`);
    }
  }
  assert.ok(rowsSeen > 1000 && late > 30, `${rowsSeen} rows, ${late} late scans`);
});
