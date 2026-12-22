import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UNPROVEN, planProblem } from '../src/planner/check.js';
import { followUp } from '../src/planner/follow.js';
import { daysToFix } from '../src/planner/common.js';
import { makePlan } from '../src/planner/index.js';
import { Paid, buildCatalog, oldestCloser, positionOf } from '../src/planner/catalog.js';
import { INCONCLUSIVE, Site, WORK, allowWork } from '../src/planner/site.js';
import {
  compareVersions, inside, packageKey, splitPackageKey, versionKey,
} from '../src/versions.js';

const RANGE = [{ introduced: '1.0.0', fixed: '1.2.0' }];

const keyOf = (name) => (name.includes('/') ? name : `plain/${name}`);
const keyed = (rows) => new Map(Object.entries(rows).map(([name, row]) => [keyOf(name), row]));

/** `{ 'wren/api 2.0.0': { 'wren/libz': '1.1.0 2.0.0' } }`: api 2.0.0 requires libz from 1.1.0 up to,
 *  but excluding, 2.0.0; `-` leaves an end open. */
function requirements(rows) {
  const requires = new Map();
  for (const [release, wanted] of Object.entries(rows)) {
    const [key, version] = release.split(' ');
    if (!requires.has(key)) requires.set(key, new Map());
    requires.get(key).set(version, Object.entries(wanted).map(([name, range]) => {
      const [introduced, fixed] = range.split(' ').map((end) => (end === '-' ? null : end));
      return { package: name, range: { introduced, fixed } };
    }));
  }
  return requires;
}

/** A planner input from short rows; a package without an ecosystem is `plain`. Exposures follow
 *  from rule 2 and open on `day` unless `opened` says otherwise. */
function world({ day = 7, slots = 10, deployments, releases, advisories, opened = {}, plans, yanked = {}, freezes = {}, requires = {} }) {
  const input = {
    day, slots, plans, yanked: keyed(yanked), requires: requirements(requires), freezes: new Map(Object.entries(freezes)),
    deployments: new Map(deployments.map(([id, packages, extra]) => [id, {
      deployment_id: id, criticality: 1, windows: [0, 1, 2, 3, 4, 5, 6], ...extra, packages: keyed(packages),
    }])),
    releases: keyed(releases),
    advisories: new Map(advisories.map(([id, name, ranges, severity, extra]) => [id, {
      advisory_id: id, ...splitPackageKey(keyOf(name)), ranges, severity, likelihood: 0,
      published_day: day, exploited_day: null, ...extra,
    }])),
    exposures: new Map(),
  };
  for (const [id, deployment] of input.deployments) {
    const open = new Map();
    for (const [advisoryId, { ecosystem, package: name, ranges, severity }] of input.advisories) {
      const running = deployment.packages.get(packageKey(ecosystem, name));
      if (running === undefined || !inside(ecosystem, running, ranges)) continue;
      const openedDay = opened[`${id}/${advisoryId}`] ?? day;
      open.set(advisoryId, { opened_day: openedDay, fix_by: openedDay + daysToFix(severity) });
    }
    if (open.size) input.exposures.set(id, open);
  }
  return input;
}

const short = (upgrades) => upgrades.map((u) =>
  `${u.deployment_id} ${u.ecosystem === 'plain' ? '' : `${u.ecosystem}/`}${u.package} ${u.version}`);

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
  const pick = (list) => list[below(list.length)];
  const spelled = {
    plain: () => `1.${below(4)}.${below(3)}`,
    wren: () => `1.${below(4)}.0${pick(['', '-rc.1', '-2', '+b1', '+b2'])}`,
    heron: () => `1.${below(4)}${pick(['', '.0', 'rc1', '.post1', '.dev0'])}`,
    crane: () => `1.${below(4)}${pick(['', '-0', '-1', '~rc1', '+x'])}`,
  };
  const bound = { plain: (n) => `1.${n}.0`, wren: (n) => `1.${n}.0`, heron: (n) => `1.${n}`, crane: (n) => `0:1.${n}` };
  const releases = {};
  const yanked = {};
  const requires = {};
  const peers = { 'plain/p': ['plain/q'], 'plain/q': ['plain/p', 'plain/none'], 'wren/p': ['wren/q'], 'wren/q': ['wren/p'] };
  for (const key of ['plain/p', 'plain/q', 'wren/p', 'wren/q', 'heron/p', 'crane/r']) {
    const { ecosystem } = splitPackageKey(key);
    const list = new Map(Array.from({ length: 2 + below(7) }, spelled[ecosystem])
      .map((text) => [versionKey(ecosystem, text), text]));
    releases[key] = [...list.values()];
    for (const version of releases[key]) for (const peer of peers[key] ?? []) {
      const [a, b] = [below(4), 1 + below(4)];
      if (!below(peer === 'plain/none' ? 9 : 2)) requires[`${key} ${version}`] = { [peer]: `${below(2) || a >= b ? '-' : `1.${a}.0`} ${below(3) ? `1.${b}.0` : '-'}` };
    }
    if (!below(3)) yanked[key] = releases[key].filter(() => !below(3));
  }
  const range = (ecosystem) => {
    const [a, b] = [bound[ecosystem](below(3)), bound[ecosystem](3 + below(3))];
    return [{ introduced: below(4) ? a : null, fixed: below(4) ? b : null }];
  };
  const day = below(60);
  return world({
    day, slots: below(3) ? below(6) : 1000, yanked, requires,
    freezes: { d1: [{ from: day - 1, until: day }], d2: [{ from: day + 1, until: day + 3 }] },
    deployments: Array.from({ length: 6 }, (_, i) => [`d${i}`, Object.fromEntries(Object.entries(releases)
      .filter(() => below(3)).map(([name, list]) => [name, pick(list)])),
    { criticality: 1 + below(5), windows: [...new Set([below(7), below(7), day % 7])] }]),
    releases,
    advisories: Array.from({ length: 12 }, (_, i) => {
      const key = below(9) ? pick(Object.keys(releases)) : 'heron/unreleased';
      return [`A${i}`, key, range(splitPackageKey(key).ecosystem), below(3) ? below(101) : 0,
        { likelihood: below(2) ? below(1001) : 1000, published_day: Math.max(0, day - below(20)),
          exploited_day: below(5) ? null : day }];
    }),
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
  const up = (deployment_id, name, version) => ({ deployment_id, ecosystem: 'plain', package: name, version });
  assert.equal(planProblem(input, [up('a', 'x', '1.2.0')]), null);
  assert.match(planProblem(input, []), /could be closed/);
  assert.match(planProblem(input, [up('b', 'x', '1.2.0')]), /outside its windows or frozen/);
  assert.match(planProblem(input, [up('a', 'z', '1.2.0')]), /not running/);
  assert.match(planProblem(input, [up('a', 'x', '1.9.0')]), /unreleased/);
  assert.match(planProblem(input, [up('a', 'y', '1.0.0')]), /not newer/);
  assert.match(planProblem(input, [up('a', 'x', '1.2.0'), up('a', 'x', '1.2.0')]), /twice/);
  assert.match(planProblem({ ...input, slots: 0 }, [up('a', 'x', '1.2.0')]), /slots/);
});

test('the catalog finds the same oldest closing release as reading the rules word by word', () => {
  let found = 0;
  for (let seed = 1; seed <= 500; seed += 1) {
    const input = randomWorld(seed);
    for (const advisory of input.advisories.values()) advisory.ranges.push(advisory.ranges[0], { introduced: null, fixed: { plain: '1.0.2', wren: '1.0.0-3', heron: '1.0.post1', crane: '1.0-1' }[advisory.ecosystem] });
    const catalog = buildCatalog(input);
    for (const [id, { ecosystem, package: name, ranges }] of input.advisories) {
      const key = packageKey(ecosystem, name);
      const entry = catalog.packages.get(key);
      for (const running of input.releases.get(key) ?? []) {
        const gone = (input.yanked.get(key) ?? []).map((v) => versionKey(ecosystem, v));
        const expected = input.releases.get(key).filter((v) => compareVersions(ecosystem, v, running) > 0
          && !inside(ecosystem, v, ranges) && !gone.includes(versionKey(ecosystem, v)))
          .sort((a, b) => compareVersions(ecosystem, a, b))[0];
        const at = oldestCloser(entry.nextOffered, positionOf(entry, running), catalog.spans.get(id));
        assert.equal(entry.versions[at], expected, `seed ${seed}`);
        found += at >= 0;
      }
    }
  }
  assert.ok(found > 1000);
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
    for (const freeze of [...far.freezes.values()].flat()) {
      freeze.from = later(freeze.from);
      freeze.until = later(freeze.until);
    }
    for (const policy of ['start', 'best']) assert.deepEqual(makePlan(far, policy), makePlan(input, policy));
  }
});

for (const ecosystem of ['plain', 'crane']) {
  test(`one ${ecosystem} package with nearly every release and every advisory plans well within a second`, () => {
    const list = Array.from({ length: 2901 }, (_, i) => `1.${i}.0`);
    const name = `${ecosystem}/x`;
    const input = world({
      day: 179, slots: 200,
      deployments: Array.from({ length: 300 }, (_, i) => [`d${i}`, { [name]: list[i] }]),
      releases: { [name]: list }, yanked: { [name]: list.slice(1000, 2000) },
      advisories: Array.from({ length: 600 }, (_, i) => [`A${i}`, name,
        Array.from({ length: 10 }, (__, r) => ({ introduced: `1.${r * 280}.0`, fixed: `1.${r * 280 + 270 - i % 9}.0` })),
        40 + i % 61, { published_day: i % 179 }]),
    });
    for (const open of input.exposures.values()) for (const e of open.values()) e.fix_by = 100;
    for (const policy of ['start', 'best']) {
      const started = performance.now();
      const upgrades = makePlan(input, policy);
      const took = performance.now() - started;
      assert.equal(planProblem(input, upgrades), null);
      assert.ok(took < 700, `${policy} took ${took} ms`);
      if (process.env.TIMING) console.error(ecosystem, policy, took);
    }
  });
}

const FIX = [{ introduced: null, fixed: '2.0' }];

for (const policy of ['start', 'best']) {
  test(`${policy}: upgrades of one heron package to one version share a slot; ecosystems do not`, () => {
    const parts = {
      deployments: ['d1', 'd2', 'd3'].map((id) => [id, { 'heron/libz': '1.0', 'crane/libz': '1.0', libz: '1.0.0' }]),
      releases: { 'heron/libz': ['1.0', '2.0'], 'crane/libz': ['1.0', '2.0'], libz: ['1.0.0', '2.0.0'] },
      advisories: [['A1', 'heron/libz', FIX, 80], ['A2', 'crane/libz', FIX, 60],
        ['A3', 'libz', [{ introduced: null, fixed: '2.0.0' }], 40]],
    };
    const count = (slots) => makePlan(world({ ...parts, slots }), policy).length;
    assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(count), [0, 3, 6, 7, 8, 9, 9]);
    assert.deepEqual(short(makePlan(world({ ...parts, slots: 1 }), policy)).sort(),
      ['d1 heron/libz 2.0', 'd2 heron/libz 2.0', 'd3 heron/libz 2.0']);
  });

  test(`${policy}: never to a yanked release, however the yank wrote it`, () => {
    const parts = { deployments: [['a', { 'heron/x': '0!1.0.0' }]], releases: { 'heron/x': ['1.0', '2.0', '2.1'] },
      advisories: [['A1', 'heron/x', FIX, 50]] };
    assert.deepEqual(short(makePlan(world({ ...parts, yanked: { 'heron/x': ['2.0.0'] } }), policy)), ['a heron/x 2.1']);
    assert.deepEqual(makePlan(world({ ...parts, yanked: { 'heron/x': ['2.0.0', '2.1'] } }), policy), []);
  });

  test(`${policy}: a deployment is frozen from the first to the last day of each freeze`, () => {
    const on = (day) => makePlan(world({
      day, deployments: [['a', { x: '1.0.0' }]], releases: { x: ['1.0.0', '1.2.0'] },
      advisories: [['A1', 'x', RANGE, 50]], freezes: { a: [{ from: 12, until: 15 }, { from: 14, until: 17 }] },
    }), policy).length;
    assert.deepEqual([11, 12, 15, 16, 17, 18].map(on), [1, 0, 0, 0, 0, 1]);
  });
}

test('start: with no slot left, a newer version that already has one closes the exposure', () => {
  const input = world({
    slots: 1, deployments: [['a', { 'heron/x': '1.0' }, { criticality: 5 }], ['b', { 'heron/x': '1.5' }], ['c', { 'heron/x': '3.0' }]],
    releases: { 'heron/x': ['1.0', '1.5', '1.6', '2.0', '3.0', '4.0'] },
    advisories: [['A1', 'heron/x', [{ introduced: '1.0', fixed: '1.2' }], 0, {}], ['A2', 'heron/x', FIX, 90],
      ['A3', 'heron/x', [{ introduced: '1.5', fixed: '1.6' }], 100, { exploited_day: 7 }],
      ['A4', 'heron/x', [{ introduced: '3.0', fixed: '4.0' }], 5]],
  });
  // b/A3 weighs most and takes 1.6; a/A2 wants 2.0, b is done, c wants 4.0: no slot, passed over;
  // a/A1 is closed by 1.5, but 1.6 is the version that is paid
  assert.deepEqual(short(makePlan(input, 'start')), ['b heron/x 1.6', 'a heron/x 1.6']);
});

test('start: the upgrade names the release as it was released', () => {
  const input = world({ deployments: [['a', { 'crane/x': '1.0' }]], releases: { 'crane/x': ['0:1.0-0', '0:2.00'] },
    advisories: [['A1', 'crane/x', FIX, 50]] });
  for (const policy of ['start', 'best']) assert.deepEqual(short(makePlan(input, policy)), ['a crane/x 0:2.00']);
});

test('best: a paid version takes along deployments that are only behind, and spare slots prevent', () => {
  const parts = {
    deployments: [['a', { 'heron/x': '1.0' }], ['b', { 'heron/x': '2.0' }], ['c', { y: '1.0.0' }]],
    releases: { 'heron/x': ['1.0', '2.0', '2.1'], y: ['1.0.0', '1.1.0'] }, advisories: [['A1', 'heron/x', FIX, 50]],
  };
  assert.deepEqual(short(makePlan(world({ ...parts, slots: 1 }), 'best')), ['a heron/x 2.1', 'b heron/x 2.1']);
  assert.deepEqual(short(makePlan(world({ ...parts, slots: 2 }), 'best')), ['a heron/x 2.1', 'b heron/x 2.1', 'c y 1.1.0']);
  const known = [...parts.advisories, ['A2', 'y', [{ introduced: '1.1.0', fixed: null }], 0]];
  assert.deepEqual(short(makePlan(world({ ...parts, slots: 2, advisories: known }), 'best')),
    ['a heron/x 2.1', 'b heron/x 2.1'], 'never into a release an advisory hits');
});

test('the checker counts slots and sees yanks and freezes', () => {
  const input = world({
    slots: 1, deployments: [['a', { 'heron/x': '1.0' }], ['b', { 'heron/x': '1.0' }], ['c', { 'heron/x': '1.0' }]],
    releases: { 'heron/x': ['1.0', '2.0', '2.1', '2.2'] }, yanked: { 'heron/x': ['2.2.0'] },
    advisories: [['A1', 'heron/x', FIX, 50]], freezes: { c: [{ from: 7, until: 7 }] },
  });
  const up = (deployment_id, version) => ({ deployment_id, ecosystem: 'heron', package: 'x', version });
  assert.equal(planProblem(input, [up('a', '2.0'), up('b', '2.0.0')]), null, 'the same version, one slot');
  assert.match(planProblem(input, [up('a', '2.0'), up('b', '2.1')]), /2 slots used of 1/);
  assert.match(planProblem(input, [up('a', '2.2')]), /yanked/);
  assert.match(planProblem(input, [up('c', '2.0')]), /frozen/);
  assert.match(planProblem({ ...input, slots: 2 }, [up('a', '2.0')]), /could be closed/);
});

// The example of the stage 3 specification, "Plans".
const example = (slots, more = {}) => world({
  slots, deployments: [['d', { 'wren/api': '1.0.0', 'wren/libz': '1.0.0', 'wren/worker': '1.0.0' }]],
  releases: {
    'wren/api': ['1.0.0', '2.0.0'], 'wren/libz': ['1.0.0', '1.1.0', '2.0.0'], 'wren/worker': ['1.0.0', '2.0.0'],
  },
  requires: {
    'wren/api 1.0.0': { 'wren/libz': '- 1.1.0' }, 'wren/worker 1.0.0': { 'wren/libz': '- 1.1.0' },
    'wren/api 2.0.0': { 'wren/libz': '1.1.0 -' }, 'wren/worker 2.0.0': { 'wren/libz': '1.1.0 2.0.0' },
  },
  advisories: [['A', 'wren/libz', [{ introduced: null, fixed: '1.1.0' }], 50]],
  ...more,
});
const TOGETHER = ['d wren/api 2.0.0', 'd wren/libz 1.1.0', 'd wren/worker 2.0.0'];

test('start: a set of upgrades that only works together closes what no single one can', () => {
  assert.deepEqual(short(makePlan(example(3), 'start')).sort(), TOGETHER);
  assert.deepEqual(makePlan(example(2), 'start'), [], 'with two slots no set fits');
  assert.deepEqual(short(makePlan(example(9), 'start')).sort(), TOGETHER, 'and nothing more');
});

test('start: a single upgrade goes to the oldest version that closes and keeps requirements', () => {
  const input = example(3, { requires: { 'wren/api 1.0.0': { 'wren/libz': '2.0.0 -' } } });
  assert.deepEqual(short(makePlan(input, 'start')), ['d wren/libz 2.0.0']);
});

for (const policy of ['start', 'best']) {
  test(`${policy}: a shared slot already paid makes room for a set`, () => {
    // both need api 2.0.0 and libz 1.1.0: the two slots serve them together
    const parts = { 'wren/api': '1.0.0', 'wren/libz': '1.0.0' };
    const input = example(2, {
      deployments: [['d', parts], ['e', parts]], requires: {
        'wren/api 1.0.0': { 'wren/libz': '- 1.1.0' }, 'wren/api 2.0.0': { 'wren/libz': '1.1.0 2.0.0' },
      },
    });
    assert.deepEqual(short(makePlan(input, policy)).sort(), [
      'd wren/api 2.0.0', 'd wren/libz 1.1.0', 'e wren/api 2.0.0', 'e wren/libz 1.1.0']);
  });
}

test('start: a requirement that is broken between packages that stay is left alone', () => {
  const input = world({
    deployments: [['d', { x: '1.0.0', y: '1.0.0', z: '1.0.0' }]],
    releases: { x: ['1.0.0', '1.2.0'], y: ['1.0.0'], z: ['1.0.0'] },
    requires: { 'plain/y 1.0.0': { 'plain/z': '5.0.0 -' } }, advisories: [['A', 'x', RANGE, 50]],
  });
  assert.deepEqual(short(makePlan(input, 'start')), ['d x 1.2.0']);
});

test('start: never to a release that requires a package the deployment does not run', () => {
  for (const missing of ['plain/there', 'plain/unreleased']) {
    const input = world({
      deployments: [['d', { x: '1.0.0' }]], releases: { x: ['1.0.0', '1.2.0', '1.3.0'], there: ['1.0.0'] },
      requires: { 'plain/x 1.2.0': { [missing]: '- -' } }, advisories: [['A', 'x', RANGE, 50]],
    });
    assert.deepEqual(short(makePlan(input, 'start')), ['d x 1.3.0'], missing);
  }
});

test('the checker sees broken requirements and sets that would still fit', () => {
  const up = (name, version) => ({ deployment_id: 'd', ecosystem: 'wren', package: name, version });
  const all = [up('libz', '1.1.0'), up('api', '2.0.0'), up('worker', '2.0.0')];
  assert.equal(planProblem(example(3), all), null);
  assert.match(planProblem(example(3), []), /could be closed/);
  assert.equal(planProblem(example(2), []), null);
  assert.match(planProblem(example(3), all.slice(0, 2)), /does not go with/);
  assert.match(planProblem(example(3), [up('libz', '2.0.0'), ...all.slice(1)]), /does not go with/);
});

/** Every set of upgrades of one deployment, tried one by one: [upgrades, slots] of the best that
 *  moves `goal` to `least` or later, or null. Versions are the integers from 1. */
function everySet({ running, newest, needs, goal, least, budget }) {
  let best = null;
  const at = running.slice();
  const lawful = () => at.every((v, p) => (needs[p][v] ?? []).every(([q, from, to]) =>
    (v === running[p] && at[q] === running[q]) || (at[q] >= from && at[q] < to)));
  const walk = (p) => {
    if (p < at.length) {
      for (let v = running[p]; v <= newest; v += 1) { at[p] = v; walk(p + 1); }
      at[p] = running[p];
    } else if (at[goal] > running[goal] && at[goal] >= least && lawful()) {
      const size = at.filter((v, i) => v !== running[i]).length;
      if (size <= budget && (best === null || size < best)) best = size;
    }
  };
  walk(0);
  return best;
}

test('the set search agrees with trying every set on 3,000 random deployments', () => {
  let state = 7;
  const below = (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * n);
  };
  let sets = 0;
  for (let round = 0; round < 3000; round += 1) {
    const count = 2 + below(4);
    const newest = 2 + below(3);
    const packages = Array.from({ length: count }, (_, i) => i);
    const needs = packages.map((p) => Array.from({ length: newest + 1 }, (_, v) => (v === 0 ? [] : packages
      .filter((q) => q !== p && !below(3)).map((q) => { const from = 1 + below(newest); return [q, from, from + 1 + below(newest)]; }))));
    const running = packages.map(() => 1 + below(newest));
    const releases = {};
    const requires = {};
    for (const p of packages) {
      releases[`plain/p${p}`] = Array.from({ length: newest }, (_, i) => `${i + 1}.0.0`);
      needs[p].forEach((wanted, v) => {
        requires[`plain/p${p} ${v}.0.0`] = Object.fromEntries(wanted.map(([q, from, to]) => [`plain/p${q}`, `${from}.0.0 ${to}.0.0`]));
      });
      delete requires[`plain/p${p} 0.0.0`];
    }
    const input = world({
      deployments: [['d', Object.fromEntries(running.map((v, p) => [`p${p}`, `${v}.0.0`]))]], releases, requires, advisories: [],
    });
    const catalog = buildCatalog(input);
    const site = new Site(catalog, input.deployments.get('d'));
    const [goal, least, budget] = [below(count), 1 + below(newest), below(count + 1)];
    const pack = site.packs.get(catalog.packages.get(`plain/p${goal}`));
    const found = site.smallestSet(pack, (at) => at + 1 >= least, budget, new Paid());
    assert.equal(found?.length ?? null, everySet({ running, newest, needs, goal, least, budget }), `round ${round}`);
    for (const [moved, to] of found ?? []) site.move(moved, to);
    assert.equal(site.broken(), null);
    sets += found?.length > 1;
  }
  assert.ok(sets > 100, `${sets} sets of two or more`);
});

/** Runs `body` with the searches of the named phases allowed no work at all. */
function withoutWork(phases, body) {
  const usual = { ...WORK };
  for (const phase of phases) WORK[phase] = -1;
  try { return body(); } finally { Object.assign(WORK, usual); }
}

test('a search that gives up says so, and the checker does not call the plan lawful', () => {
  const input = example(9);
  const catalog = buildCatalog(input);
  const site = new Site(catalog, input.deployments.get('d'));
  const [pack] = [...site.packs.values()].filter(({ alone }) => !alone);
  allowWork(catalog, -1);
  assert.equal(site.smallestSet(pack, () => true, 9, new Paid(), true), INCONCLUSIVE);
  assert.equal(withoutWork(['check'], () => planProblem(input, [])), UNPROVEN);
  assert.match(planProblem(input, []), /could be closed/);
  assert.equal(withoutWork(['check'], () => planProblem(input, makePlan(input, 'start'))), null, 'nothing left to search for');
});

for (const policy of ['start', 'best']) {
  test(`${policy}: when a search gives up, the check's set is taken, or else every slot is used`, () => {
    const lost = withoutWork(['choose', 'fill'], () => makePlan(example(9), policy));
    assert.deepEqual(short(lost).sort(), TOGETHER);

    const input = example(3);
    for (const name of ['s1', 's2', 's3', 's4']) {
      input.releases.set(`plain/${name}`, ['1.0.0', '1.1.0']);
      input.deployments.get('d').packages.set(`plain/${name}`, '1.0.0');
    }
    const plan = withoutWork(['choose', 'fill', 'check'], () => makePlan(input, policy));
    assert.equal(plan.length, 3);
    assert.equal(planProblem(input, plan), null);
  });
}

for (const policy of ['start', 'best']) {
  test(`${policy}: an exposure accepted on the plan's day is not owed`, () => {
    const input = world({
      slots: 2, deployments: [['a', { x: '1.0.0' }], ['b', { x: '1.0.0' }]],
      releases: { x: ['1.0.0', '1.2.0'] }, advisories: [['A', 'x', RANGE, 30]],
    });
    const accepted = (until) => {
      input.exposures.get('a').get('A').accepted_until = until;
      return short(makePlan(input, policy)).sort();
    };
    // best may use the free slot all the same
    assert.deepEqual(accepted(7), policy === 'start' ? ['b x 1.2.0'] : ['a x 1.2.0', 'b x 1.2.0'], 'until counts');
    assert.equal(planProblem(input, makePlan(input, policy)), null);
    assert.deepEqual(accepted(null), ['a x 1.2.0', 'b x 1.2.0']);
    assert.deepEqual(accepted(6), ['a x 1.2.0', 'b x 1.2.0'], 'over since yesterday');
    assert.match(planProblem(input, []), /could be closed/);
    input.exposures.get('a').get('A').accepted_until = 20;
    input.exposures.get('b').get('A').accepted_until = 7;
    assert.equal(planProblem(input, []), null);
  });
}

test('best: a slot goes to work that is owed before work whose risk is accepted', () => {
  const input = world({
    slots: 1, deployments: [['a', { x: '1.0.0' }, { criticality: 5 }], ['b', { x: '1.0.0' }]],
    releases: { x: ['1.0.0', '1.2.0'] }, advisories: [['A', 'x', RANGE, 30]],
  });
  assert.deepEqual(short(makePlan(input, 'best')), ['a x 1.2.0']);
  input.exposures.get('a').get('A').accepted_until = 30;
  assert.deepEqual(short(makePlan(input, 'best')), ['b x 1.2.0']);
});

/** Two like deployments of teams T and U; yesterday's plan upgraded those in `planned`. */
function followed(planned, reports, extra = {}) {
  const input = world({
    day: 7, slots: 1, deployments: [['a', { x: '1.0.0' }, { team_id: 'T', criticality: 5 }], ['b', { x: '1.0.0' }, { team_id: 'U', criticality: 4 }]],
    releases: { x: ['1.0.0', '1.2.0'] }, advisories: [['A', 'x', RANGE, 50, { published_day: 0 }]],
    plans: new Map([[6, { day: 6, slots: 1, upgrades: planned.map((id) => ({ deployment_id: id, ecosystem: 'plain', package: 'x', version: '1.2.0' })) }]]),
    ...extra,
  });
  const scan = (day) => ({ day, heard: day, packages: new Map([['plain/x', '1.0.0']]) });
  input.reports = new Map([['a', [0, ...reports].map(scan)], ['b', [scan(0)]]]);
  return input;
}

test('an upgrade without a result may be done: it is needed less, but no less lawful', () => {
  const input = followed(['a'], []);
  const { needed } = followUp(input);
  const chance = needed(input.deployments.get('a'), 'plain/x');
  assert.ok(chance > 0.3 && chance < 0.9, `${chance}`);
  assert.equal(needed(input.deployments.get('b'), 'plain/x'), 1);
  assert.deepEqual(short(makePlan(input, 'best')), ['b x 1.2.0'], 'the other one is surely needed');
  input.slots = 2;
  assert.equal(makePlan(input, 'best').length, 2, 'rule 4 goes by what was reported');
});

test('a scan after the plan settles that an upgrade failed', () => {
  const input = followed(['a'], [7]);
  assert.equal(followUp(input).needed(input.deployments.get('a'), 'plain/x'), 1);
  assert.deepEqual(short(makePlan(input, 'best')), ['a x 1.2.0']);
});

test('a team none of whose upgrades show results is expected to fail again', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const input = followed(ids, [], {
    deployments: [...ids, 'e'].map((id) => [id, { x: '1.0.0' }, { team_id: id === 'e' ? 'U' : 'T' }]) });
  const { carried } = followUp(input);
  assert.ok(carried(input.deployments.get('a')) < 0.5);
  assert.ok(carried(input.deployments.get('e')) > 0.8);
});

test('without reports or earlier upgrades every upgrade counts in full', () => {
  for (const input of [{ ...followed(['a'], []), reports: undefined }, { ...followed([], []) }]) {
    const { needed, carried } = followUp(input);
    assert.equal(needed(input.deployments.get('a'), 'plain/x') * carried(input.deployments.get('a')), 1);
  }
});
