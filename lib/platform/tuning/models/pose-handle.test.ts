import assert from 'node:assert/strict';
import { test } from 'node:test';
import { numberDomain } from './property-domain.ts';
import { propertyTrack, bindPropertyTrack } from './property-track.ts';

const point = (degrees: number) => ({x: .5 + .3 * Math.cos(degrees*Math.PI/180), y: .5 - .3 * Math.sin(degrees*Math.PI/180)});

test('a scalar property traces only the selected arc, reuses it on drag and reaches the full joint travel', () => {
  const hinge = propertyTrack('opening', {label: 'Hinge', domain: numberDomain({min: 15, max: 123, step: 5})});
  let calls = 0;
  const path = bindPropertyTrack(hinge, {opening: hinge.initial, weight: .8}, {from: 1, end: 10,
    base: () => 45, aspect: 16/9, project: (frame, angle) => {
      calls++;
      return frame === 5 ? point(angle) : {x: -1, y: 1};
    }});
  assert.deepEqual(path.grip(5)?.at, point(45));
  assert.equal(calls, 1);
  assert.equal(path.grip(6), null);
  const guide = path.guide?.(5);
  assert.deepEqual(guide?.[0], point(15));
  assert.deepEqual(guide?.at(-1), point(123));
  const traced = calls;
  for (const [desired, expected] of [[73,75],[133,123]]) {
    const values = path.move(5,point(desired));
    assert.ok(hinge.editor.validate(values.opening));
    assert.equal(hinge.sample(values.opening,4,45),expected);
    assert.equal(values.weight,.8);
  }
  assert.equal(calls,traced);
});
