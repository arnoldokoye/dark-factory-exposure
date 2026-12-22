import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planProblem } from '../src/planner/check.js';
import { daysToFix } from '../src/planner/common.js';
import { makePlan } from '../src/planner/index.js';
import { compareVersions, inside } from '../src/versions.js';
import { buildCatalog, oldestCloser } from '../src/planner/catalog.js';

const RANGE = [{ introduced: '1.0.0', fixed: '1.2.0' }];

/** A planner input from short rows; exposures follow from rule 2 unless an opening day is given. */
function world({ day = 7, slots = 10, deployments, releases, advisories, opened = {}, plans }) {
  const input = {
    day, slots, plans,
    deployments: new Map(deployments.map(([id, packages, extra]) => [id, {
      deployment_id: id, criticality: 1, windows: [0, 1, 2, 3, 4, 5, 6], ...extra,
      packages: new Map(Object.entries(packages)),
    }])),
    releases: new Map(Object.entries(releases)),
    advisories: new Map(advisories.map(([id, name, ranges, severity, extra]) => [id, {
      advisory_id: id, package: name, ranges, severity, likelihood: 0,
      published_day: day, exploited_day: null, ...extra,
    }])),
    exposures: new Map(),
  };
  for (const [id, deployment] of input.deployments) {
    const open = new Map();
    for (const [advisoryId, advisory] of input.advisories) {
      const running = deployment.packages.get(advisory.package);
      if (running === undefined || !inside(running, advisory.ranges)) continue;
      const openedDay = opened[`${id}/${advisoryId}`] ?? day;
      open.set(advisoryId, { opened_day: openedDay, fix_by: openedDay + daysToFix(advisory.severity) });
    }
    input.exposures.set(id, open);
  }
  return input;
}

const short = (upgrades) => upgrades.map((u) => `${u.deployment_id} ${u.package} ${u.version}`);

test('start: weight on the day decides, then deployment, then advisory', () => {
  const input = world({
    day: 40,
    deployments: [['b', { x: '1.0.0', y: '1.0.0' }], ['a', { x: '1.0.0' }], ['c', { x: '1.0.0' }, { criticality: 2 }]],
    releases: { x: ['1.2.0', '1.0.0', '1.3.0'], y: ['1.0.0', '1.2.0'] },
    advisories: [['A2', 'x', RANGE, 50], ['A1', 'y', RANGE, 50]],
  });
  assert.deepEqual(short(makePlan(input, 'start')), ['c x 1.2.0', 'a x 1.2.0', 'b y 1.2.0', 'b x 1.2.0']);
  input.exposures.get('b').get('A1').fix_by = 40;          // due today: not overdue yet
  assert.equal(short(makePlan(input, 'start'))[0], 'c x 1.2.0');
  input.exposures.get('b').get('A1').fix_by = 39;          // x5
  assert.equal(short(makePlan(input, 'start'))[0], 'b y 1.2.0');
  input.advisories.get('A2').exploited_day = 40;           // x10
  assert.deepEqual(short(makePlan(input, 'start')).slice(0, 2), ['c x 1.2.0', 'a x 1.2.0']);
});

test('start: the first advisory of a package picks the oldest version outside its own ranges', () => {
  const input = world({
    deployments: [['a', { x: '1.0.0' }]],
    releases: { x: ['1.3.0', '1.1.0', '1.0.0'] },
    advisories: [['A1', 'x', [{ introduced: '1.0.0', fixed: '1.1.0' }], 90], ['A2', 'x', RANGE, 10]],
  });
  assert.deepEqual(short(makePlan(input, 'start')), ['a x 1.1.0']);
  assert.deepEqual(short(makePlan(input, 'best')), ['a x 1.3.0'], 'best closes both');
});

for (const policy of ['start', 'best']) {
  test(`${policy}: no slots, no window, no fix released: nothing planned`, () => {
    const parts = {
      deployments: [['a', { x: '1.0.0' }]], releases: { x: ['1.0.0', '1.2.0'] },
      advisories: [['A1', 'x', RANGE, 50]],
    };
    assert.deepEqual(makePlan(world({ ...parts, slots: 0 }), policy), []);
    assert.deepEqual(makePlan(world({ ...parts, deployments: [['a', { x: '1.0.0' }, { windows: [1] }]] }), policy), []);
    assert.deepEqual(makePlan(world({ ...parts, releases: { x: ['1.0.0', '1.1.0'] } }), policy), []);
    assert.deepEqual(makePlan(world({ ...parts, deployments: [['a', {}]] }), policy), []);
  });

  test(`${policy}: a severity-0 exposure is still closed when a slot is free`, () => {
    const input = world({
      deployments: [['a', { x: '1.0.0' }]], releases: { x: ['1.0.0', '1.2.0'] },
      advisories: [['A1', 'x', RANGE, 0]],
    });
    assert.deepEqual(short(makePlan(input, policy)), ['a x 1.2.0']);
  });
}

test('best: a closing upgrade that opens something worse is made only because rule 4 asks', () => {
  const input = world({
    deployments: [['a', { x: '1.0.0' }]], releases: { x: ['1.0.0', '1.2.0'] },
    advisories: [['A1', 'x', RANGE, 1], ['A2', 'x', [{ introduced: '1.2.0', fixed: null }], 90]],
  });
  assert.deepEqual(short(makePlan(input, 'best')), ['a x 1.2.0']);
});

test('best: with one slot, the deployment that cannot wait goes first', () => {
  const input = world({
    slots: 1, deployments: [['a', { x: '1.0.0' }], ['b', { x: '1.0.0' }, { windows: [0] }]],
    releases: { x: ['1.0.0', '1.2.0'] }, advisories: [['A1', 'x', RANGE, 50]],
  });
  assert.deepEqual(short(makePlan(input, 'best')), ['b x 1.2.0']);
});

test('best: one upgrade closing many small exposures beats one closing a larger single one', () => {
  const input = world({
    slots: 1, deployments: [['a', { x: '1.0.0' }], ['b', { y: '1.0.0' }]],
    releases: { x: ['1.0.0', '1.2.0'], y: ['1.0.0', '1.2.0'] },
    advisories: [['A1', 'x', RANGE, 60], ...[2, 3, 4, 5].map((n) => [`A${n}`, 'y', RANGE, 50])],
  });
  assert.deepEqual(short(makePlan(input, 'start')), ['a x 1.2.0']);
  assert.deepEqual(short(makePlan(input, 'best')), ['b y 1.2.0']);
});

test('an unknown policy is an error', () => {
  assert.throws(() => makePlan(world({ deployments: [], releases: {}, advisories: [] }), 'other'));
});

/** A small deterministic generator, so a failure can be repeated from its seed. */
function randomWorld(seed) {
  let state = seed * 2654435761 % 2 ** 32;
  const below = (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * n);
  };
  const v = () => `1.${below(4)}.${below(3)}`;
  const releases = {};
  for (const name of ['p', 'q', 'r', 's']) releases[name] = [...new Set(Array.from({ length: 2 + below(6) }, v))];
  const range = () => {
    const [a, b] = [`1.${below(3)}.0`, `1.${3 + below(3)}.0`];
    return [{ introduced: below(4) ? a : null, fixed: below(4) ? b : null }];
  };
  const day = below(60);
  return world({
    day, slots: below(3) ? below(6) : 1000,
    deployments: Array.from({ length: 6 }, (_, i) => [`d${i}`, Object.fromEntries(Object.entries(releases)
      .filter(() => below(3)).map(([name, list]) => [name, list[below(list.length)]])),
    { criticality: 1 + below(5), windows: [...new Set([below(7), below(7), day % 7])] }]),
    releases,
    advisories: Array.from({ length: 12 }, (_, i) => [`A${i}`, below(9) ? 'pqrs'[below(4)] : 'unreleased', range(),
      below(3) ? below(101) : 0, { likelihood: below(2) ? below(1001) : 1000, published_day: Math.max(0, day - below(20)),
        exploited_day: below(5) ? null : day }]),
    plans: new Map([[0, { day: 0, slots: 3 }]]),
  });
}

test('both policies keep rules 3 and 4 and leave their input alone on 1,500 random fleets', () => {
  const quiet = console.error;
  const complaints = [];
  console.error = (line) => complaints.push(line);
  try {
    for (let seed = 1; seed <= 1500; seed += 1) {
      const input = randomWorld(seed);
      const before = structuredClone(input);
      for (const policy of ['start', 'best']) {
        const upgrades = makePlan(input, policy);
        assert.equal(planProblem(input, upgrades), null, `seed ${seed} ${policy}`);
        assert.deepEqual(makePlan(input, policy), upgrades, 'the same input gives the same plan');
      }
      assert.deepEqual(input, before);
    }
  } finally {
    console.error = quiet;
  }
  assert.deepEqual(complaints, [], 'the fallback was never needed');
});

test('the checker sees each broken rule', () => {
  const input = world({
    slots: 2, deployments: [['a', { x: '1.0.0', y: '1.2.0' }], ['b', { x: '1.0.0' }, { windows: [1] }]],
    releases: { x: ['1.0.0', '1.2.0'], y: ['1.0.0', '1.2.0'] }, advisories: [['A1', 'x', RANGE, 5]],
  });
  const up = (deployment_id, name, version) => ({ deployment_id, package: name, version });
  assert.equal(planProblem(input, [up('a', 'x', '1.2.0')]), null);
  assert.match(planProblem(input, []), /could be closed/);
  assert.match(planProblem(input, [up('b', 'x', '1.2.0')]), /outside/);
  assert.match(planProblem(input, [up('a', 'z', '1.2.0')]), /not running/);
  assert.match(planProblem(input, [up('a', 'x', '1.9.0')]), /unreleased/);
  assert.match(planProblem(input, [up('a', 'y', '1.0.0')]), /not newer/);
  assert.match(planProblem(input, [up('a', 'x', '1.2.0'), up('a', 'x', '1.2.0')]), /twice/);
  assert.match(planProblem({ ...input, slots: 0 }, [up('a', 'x', '1.2.0')]), /slots/);
});

test('the catalog finds the same oldest closing release as reading section 14 word by word', () => {
  for (let seed = 1; seed <= 500; seed += 1) {
    const input = randomWorld(seed);
    const catalog = buildCatalog(input);
    for (const advisory of input.advisories.values()) {
      advisory.ranges.push({ introduced: '1.1.1', fixed: '1.2.1' });       // overlaps and gaps
    }
    const wide = buildCatalog(input);
    for (const advisory of input.advisories.values()) {
      for (const running of input.releases.get(advisory.package) ?? []) {
        for (const [ranges, known] of [[advisory.ranges.slice(0, 1), catalog], [advisory.ranges, wide]]) {
          const expected = input.releases.get(advisory.package)
            .filter((v) => compareVersions(v, running) > 0 && !inside(v, ranges)).sort(compareVersions)[0] ?? null;
          assert.equal(oldestCloser(known, running, advisory), expected, `seed ${seed}`);
        }
      }
    }
  }
});

test('days as BigInts, or beyond exact numbers, plan like the same days shifted by whole weeks', () => {
  const weeks = 7n * (2n ** 60n);
  for (let seed = 1; seed <= 200; seed += 1) {
    const input = randomWorld(seed);
    const far = structuredClone(input);
    const later = (day) => (day === null ? null : BigInt(day) + weeks);
    far.day = later(far.day);
    for (const a of far.advisories.values()) {
      a.published_day = later(a.published_day);
      a.exploited_day = later(a.exploited_day);
    }
    for (const open of far.exposures.values()) for (const e of open.values()) {
      e.opened_day = later(e.opened_day);
      e.fix_by = later(e.fix_by);
    }
    for (const plan of far.plans.values()) plan.day = later(plan.day);
    for (const policy of ['start', 'best']) assert.deepEqual(makePlan(far, policy), makePlan(input, policy));
  }
});

test('one package with nearly every release and every advisory still plans well within a second', () => {
  const list = Array.from({ length: 2901 }, (_, i) => `1.${i}.0`);
  const input = world({
    day: 179, slots: 1000,
    deployments: Array.from({ length: 300 }, (_, i) => [`d${i}`, { x: list[i] }]),
    releases: { x: list },
    advisories: Array.from({ length: 600 }, (_, i) => [`A${i}`, 'x',
      Array.from({ length: 10 }, (__, r) => ({ introduced: `1.${r * 280}.0`, fixed: `1.${r * 280 + 270 - i % 9}.0` })),
      40 + i % 61, { published_day: i % 179 }]),
    opened: {},
  });
  for (const open of input.exposures.values()) for (const e of open.values()) e.fix_by = 100;
  for (const policy of ['start', 'best']) {
    const started = performance.now();
    const upgrades = makePlan(input, policy);
    const took = performance.now() - started;
    assert.equal(planProblem(input, upgrades), null);
    assert.ok(took < 700, `${policy} took ${took} ms`);
    if (process.env.TIMING) console.error(policy, took);
  }
});
