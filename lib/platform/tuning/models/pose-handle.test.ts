import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combineTuningGizmos } from './tuning-gizmo.ts';
import { definePoseJoint } from './pose-joint.ts';
import { poseKnob } from './tuning-knobs.ts';
import { definePoseHandle } from './pose-handle.ts';

const knob = poseKnob('opening', { label: 'Hinge', initial: 45, joint: definePoseJoint({min: 15, max: 123}), step: 5 });
const values = { opening: 45, weight: .8 };
const point = (angle: number) => ({ x: .5 + .3 * Math.cos(angle * Math.PI / 180), y: .5 - .3 * Math.sin(angle * Math.PI / 180) });
const path = definePoseHandle(knob, values, {
  target: 'board', aspect: 16/9, project: (frame, angle) => frame === 5 ? point(angle) : null,
});

test('a projected hinge follows its arc, lands once on the joint grid and stops at the last legal detent', () => {
  const [grip] = path.grips(5);
  assert.deepEqual(grip.at, point(45));
  assert.deepEqual(grip.guide?.[0], point(15));
  assert.deepEqual(grip.guide?.at(-1), point(120));
  assert.deepEqual(path.grips(6), []);
  assert.deepEqual(path.moveGrip(grip, 5, grip.at, point(73)), { opening: 75, weight: .8 });
  assert.deepEqual(path.moveGrip(grip, 5, grip.at, point(133)), { opening: 120, weight: .8 });

});

test('two joints sharing a target receive their own inverse and have one hit region', () => {
  const weight = poseKnob('weight', { label: 'Weight', initial: .8, joint: definePoseJoint({min: 0, max: 1}) });
  const aim = definePoseHandle(weight, values, { target: 'board', project: (_frame, x) => ({ x, y: .7 }) });
  const rig = combineTuningGizmos(path, aim);
  const [, grip] = rig.grips(5);
  assert.equal(rig.region('board', 5)?.x, point(45).x);
  assert.equal(rig.region('missing', 5), null);
  assert.deepEqual(rig.moveGrip(grip, 5, grip.at, { x: .4, y: .9 }), { opening: 45, weight: .4 });
});
