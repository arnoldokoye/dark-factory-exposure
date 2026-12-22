import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersions, inside, parseVersion } from '../src/versions.js';

test('a version is three numbers without leading zeros and nothing else', () => {
  assert.deepEqual(parseVersion('0.10.999999999'), [0, 10, 999999999]);
  for (const bad of ['1.2', '1.2.3.4', '01.0.0', '1.0.00', '1.0.1000000000', '1.0.0\n', ' 1.0.0',
    'v1.0.0', '1.0.0-rc1', '-1.0.0', '', null, 100, ['1.0.0']]) assert.equal(parseVersion(bad), null);
});

test('versions compare as numbers, component by component', () => {
  assert.ok(compareVersions('1.10.0', '1.9.0') > 0);
  assert.ok(compareVersions('2.0.0', '1.999999999.999999999') > 0);
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
});

test('a range holds its introduced version and not its fixed one; null is open', () => {
  const range = [{ introduced: '1.0.0', fixed: '1.2.0' }];
  assert.deepEqual(['0.9.9', '1.0.0', '1.1.9', '1.2.0'].map((v) => inside(v, range)),
    [false, true, true, false]);
  assert.ok(inside('0.0.0', [{ introduced: null, fixed: '1.0.0' }]));
  assert.ok(inside('9.0.0', [{ introduced: '1.0.0', fixed: null }]));
  assert.ok(inside('5.5.5', [...range, { introduced: null, fixed: null }]));
});
