import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compareVersions, inside, packageKey, parseVersion, splitPackageKey, versionKey,
} from '../src/versions.js';

/** Each version is older than the next; versions in one inner list are the same version. */
function assertOrder(ecosystem, ...groups) {
  groups.forEach((group, i) => groups.forEach((other, j) => {
    for (const a of group) for (const b of other) {
      assert.equal(Math.sign(compareVersions(ecosystem, a, b)), Math.sign(i - j), `${ecosystem} ${a} ${b}`);
      assert.equal(versionKey(ecosystem, a) === versionKey(ecosystem, b), i === j, `${a} ${b}`);
    }
  }));
}

function assertRefused(ecosystem, ...texts) {
  for (const text of [...texts, '', ' ', null, undefined, 1, ['1.0.0'], '1.0.0\n', ' 1.0.0', '1.0.0 ', '1.0.0é']) {
    assert.equal(parseVersion(ecosystem, text), null, `${ecosystem} ${JSON.stringify(text)}`);
  }
}

test('plain', () => {
  assertOrder('plain', ['0.0.0'], ['1.9.0'], ['1.10.0'], ['1.999999999.9'], ['2.0.0']);
  assertRefused('plain', '1.2', '1.2.3.4', '01.0.0', '1.0.1000000000', '1.0.0-rc.1', 'v1.0.0', '-1.0.0');
});

test('wren', () => {
  assertOrder('wren', ['1.0.0--'], ['1.0.0-0a'], ['1.0.0-Alpha'], ['1.0.0-alpha', '1.0.0-alpha+x'], ['1.0.0-alpha.beta'],
    ['1.0.0-alpha.1'], ['1.0.0-alpha.1.a'], ['1.0.0-beta'], ['1.0.0-beta.2'], ['1.0.0-beta.11'], ['1.0.0-rc.1'],
    ['1.0.0-0'], ['1.0.0-9'], ['1.0.0-10'], ['1.0.0', '1.0.0+b1', '1.0.0+b2.007'], ['1.0.1-a'], ['1.10.0']);
  assertRefused('wren', '1.0', '1.0.0-', '1.0.0+', '1.0.0-01', '1.0.0-a..b', '1.0.0-1000000000', '1.0.0+a+b',
    '1.0.0-a_b', '1.00.0');
  assert.ok(parseVersion('wren', '1.0.0+01.1000000000'), 'build metadata has no numbers');
});

test('heron', () => {
  assertOrder('heron', ['2.0.dev0'], ['2.0.dev1'], ['2.0a0'], ['2a1', '2.0.0a1'], ['2.0b1'], ['2.0rc1'], ['2.0rc10'],
    ['2', '2.0', '0!2.0.0.0.0'], ['2.0.post0'], ['2.0.post3'], ['2.0.0.0.1.dev0'], ['2.0.1'], ['2.10'], ['1!0.1']);
  assertRefused('heron', '1.0.0.0.0.0', '01', '1.01', '1.0a', '1.0a01', '1.0.a1', '1.0post1', '1.0a1.post1', '1.0c1',
    '1.0.post', '!1.0', '01!1.0', '1.', '1.0-1', '1000000000');
});

test('crane', () => {
  assertOrder('crane', ['1.0~~'], ['1.0~~a'], ['1.0~'], ['1.0~rc1'], ['1.0-~1'], ['1.0', '1.0-0', '0:1.00', '1.', '1.0-00'],
    ['1.0-0a'], ['1.0-1'], ['1.0-1.1'], ['1.0-10'], ['1.0A'], ['1.0a'], ['1.0a+'], ['1.0b'],
    ['1.0.1'], ['1.0+x'], ['1.1', '1.01'], ['1:0.1']);
  assertRefused('crane', 'a1', '~1', '1-', '1-2-3', '1:2:3', ':1', '01:1', '1000000000', '1.0-0000000001', '1_0', '1.0-a:b');
  assert.ok(parseVersion('crane', '1.000000001'), 'nine digits with leading zeros');
});

test('no version belongs to an unknown ecosystem', () => {
  for (const ecosystem of ['', 'Plain', 'toString', '__proto__', null, undefined]) {
    assert.equal(parseVersion(ecosystem, '1.0.0'), null);
  }
});

test('at most 64 characters', () => {
  const cases = { wren: ['1.0.0-', 'a'], crane: ['1.', 'a'] };
  for (const [ecosystem, [head, fill]] of Object.entries(cases)) {
    assert.ok(parseVersion(ecosystem, head + fill.repeat(64 - head.length)));
    assert.equal(parseVersion(ecosystem, head + fill.repeat(65 - head.length)), null);
  }
});

test('a range holds its introduced version, however written, and not its fixed one; null is open', () => {
  const range = [{ introduced: '1.0', fixed: '2.0' }];
  assert.deepEqual(['1.0rc1', '1', '0!1.0.0', '2.0rc1', '2'].map((v) => inside('heron', v, range)),
    [false, true, true, true, false]);
  assert.ok(inside('crane', '0~', [{ introduced: null, fixed: '0' }]));
  assert.ok(inside('plain', '9.0.0', [{ introduced: '1.0.0', fixed: null }]));
  assert.ok(inside('wren', '1.0.0', [{ introduced: '2.0.0', fixed: null }, { introduced: null, fixed: null }]));
});

test('package keys sort as ecosystem, then name, and split again', () => {
  const pairs = [['crane', 'z'], ['heron', '0a'], ['heron', 'a'], ['heron', 'a-b'], ['heron', 'a0'], ['plain', 'a'], ['wren', 'a']];
  const keys = pairs.map(([ecosystem, name]) => packageKey(ecosystem, name));
  assert.deepEqual([...keys].reverse().sort(), keys);
  assert.deepEqual(splitPackageKey('heron/a-b'), { ecosystem: 'heron', package: 'a-b' });
});
