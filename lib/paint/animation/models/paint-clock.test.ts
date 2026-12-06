import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paintNodeClockSteps, paintNodeTimeAt } from './paint-clock.ts';
import { paintPlaceClipAt } from './paint-motion-clips.ts';
import { mixPaintNumbers } from './paint-value.ts';
import { paintMoment } from '#lib/paint/painting/models/stamp-paint-frame-state.ts';
import { performance } from '#lib/platform/tuning/models/move.ts';

test('a directed pose stays on its drawing through the shutter and samples the move on the next drawing', () => {
  const move = performance(0, [{at: 1, duration: 0.5, to: 60}]);
  const held = paintNodeClockSteps({hold: 2});
  const poseAt = (at: number, frame: number) => move(paintNodeTimeAt(held, paintMoment(at, frame), 24));
  assert.equal(poseAt(1 - 1 / 120, 1), 0);
  assert.equal(poseAt(1 + 1 / 120, 1), 0);
  assert.ok(Math.abs(poseAt(1.09, 1.09) - 10) < 1e-10);
  assert.equal(move(paintNodeTimeAt([], paintMoment(1.125), 24)), 15);
});

test('a placement already in motion at scene zero exposes its true opening shutter position', () => {
  const value = performance({ x: 0 }, [{ at: -1, duration: 2, to: { x: 20 } }], mixPaintNumbers);
  assert.equal(paintPlaceClipAt({ kind: 'place', value }, paintMoment(-0.025, 0)).x, 9.75);
});
