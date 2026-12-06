import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flatPoseAt } from './flat-blockout-pose.ts';

const rest = { x: 0, y: 0 };

test('a piece rests until its key, then arrives over the key\'s frames and holds', () => {
  const moves = { x: [{ at: 30, to: 100, duration: 10 }] };
  assert.deepEqual(flatPoseAt(rest, moves, 29), rest);
  assert.ok(flatPoseAt(rest, moves, 35).x > 0 && flatPoseAt(rest, moves, 35).x < 100);
  assert.deepEqual(flatPoseAt(rest, moves, 40), { x: 100, y: 0 });
  assert.deepEqual(flatPoseAt(rest, moves, 400), { x: 100, y: 0 });
});

test('keys apply in order of their frame, and one starting mid-move takes over from where the move had got to', () => {
  const moves = { x: [{ at: 20, to: 0, duration: 10 }, { at: 0, to: 100, duration: 40 }] };
  const handover = flatPoseAt(rest, moves, 20).x;
  assert.ok(handover > 0 && handover < 100);
  assert.ok(flatPoseAt(rest, moves, 25).x < handover);
  assert.equal(flatPoseAt(rest, moves, 30).x, 0);
});
