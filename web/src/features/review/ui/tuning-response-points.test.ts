import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isResponseCurve } from '#lib/platform/tuning/models/response-curve.ts';
import { addResponsePoint, moveResponsePoint, nextResponsePoint } from './tuning-response-points.ts';

test('a point can reverse the shape, move to either rail, and keep the original motion data intact', () => {
  const base = { mass: .86, points: [{ x: 0, y: .04, slope: 0 }, { x: .27, y: .27, slope: 2 }, { x: 1, y: 1, slope: 0 }] };
  const { index, curve } = addResponsePoint(base, { x: .85, y: .15 });
  assert.equal(index, 2);
  assert.deepEqual(curve.points[index], { x: .85, y: .15 });
  assert.equal(nextResponsePoint(curve).x, (.27 + .85) / 2);
  const moved = moveResponsePoint(curve, index, { x: 0, y: -1 });
  assert.ok('mass' in moved);
  assert.equal(moved.mass, base.mass);
  assert.equal(moved.points[2].y, 0);
  assert.ok(isResponseCurve(moved));
  assert.deepEqual(moved.points[1], base.points[1]);
  assert.equal(moveResponsePoint(moved, 0, { x: .8, y: 2 }).points[0].x, 0);
  assert.strictEqual(moveResponsePoint(base, 1, base.points[1]), base);
});
