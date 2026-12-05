import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boundedLoop, loopFrameAt, markedLoop, proposedLoop } from './tuning-loop.ts';

test('a proposed loop brackets the actual nearby appearance including a lead and reaction', () => {
  const intervals = [{from: 2, end: 10}, {from: 100, end: 156}];
  assert.deepEqual(proposedLoop(intervals, 105, 25, 160), {from: 90, end: 159});
  assert.deepEqual(proposedLoop(intervals, 0, 25, 160), {from: 0, end: 19});
});

test('crossing marks and shortening the edit always leave a playable range', () => {
  assert.deepEqual(markedLoop({from: 4, end: 10}, 'from', 30), {from: 30, end: 30});
  assert.deepEqual(markedLoop({from: 4, end: 10}, 'end', 1), {from: 1, end: 1});
  assert.deepEqual(boundedLoop({from: 30, end: 50}, 26), {from: 25, end: 25});
});

test('loop playback includes both marks and handles dropped ticks and one-frame ranges', () => {
  const range = {from: 40, end: 42};
  assert.deepEqual([0, 1, 2, 3, 10].map(t => loopFrameAt(41, t, range)), [41, 42, 40, 41, 42]);
  assert.equal(loopFrameAt(68, 0, range), 40);
  assert.deepEqual([0, -1, -2, -3, -10].map(t => loopFrameAt(41, t, range)), [41, 40, 42, 41, 40]);
  assert.equal(loopFrameAt(68, -3, range), 42);
  assert.equal(loopFrameAt(10, 75, {from: 30, end: 30}), 30);
});
