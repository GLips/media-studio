import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rhythmFrames } from './tuning-rhythm.ts';

test('a shared rhythm fits all attacks before the cut, even when a dense stutter rounds to adjacent frames', () => {
  assert.deepEqual(rhythmFrames({ from: 5, end: 50, count: 3, shape: 'even' }), [5, 20, 35]);
  const stutter = rhythmFrames({ from: 0, end: 45, count: 8, shape: 'stutter' });
  assert.equal(stutter.length, 8);
  assert.ok(stutter[1] - stutter[0] > stutter[7] - stutter[6]);
  assert.ok(stutter[7] < 45);
  assert.deepEqual(rhythmFrames({ from: 5, end: 8, count: 9, shape: 'accelerate' }), [5, 6, 7]);
  assert.deepEqual(rhythmFrames({ from: 5, end: 5, count: 5, shape: 'even' }), []);
  assert.deepEqual(rhythmFrames({ from: 5, end: 15, count: 2, shape: p => p ** 2 }), [5, 8]);
  assert.throws(() => rhythmFrames({ from: 0, end: 10, count: 4, shape: p => 1 - p }), /forward/);
});
