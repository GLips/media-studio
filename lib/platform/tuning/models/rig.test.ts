import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindMoveProperty, moveProperty } from './move-property.ts';
import { pointDomain } from './property-domain.ts';
import { defineRig } from './rig.ts';

test('a point joint keeps its part and native travel when bound to a move', () => {
  const foot = { part: 'foot', ...pointDomain({width: 42, height: 16}) } as const;
  const parts: readonly {id: string}[] = [{id: 'foot'}];
  const spec = {parts, joints: {plant: foot}, poses: {}, checks: []};
  const puppet = defineRig(spec);
  const plant = moveProperty('plant', {label: 'Plant', domain: puppet.joints.plant});
  const track = bindMoveProperty(plant, {plant: plant.initial}, {from: 0, end: 2, base: () => ({x: 20, y: 10})});
  assert.equal(track.part, 'foot');
  assert.ok(track.accepts({x: 42, y: 16}));
  assert.ok(!track.accepts({x: 43, y: 16}));
  const other: typeof parts = [{id: 'wing'}];
  assert.throws(() => defineRig({...spec, parts: other}), /unknown part 'foot'/);
  assert.throws(() => defineRig({...spec, parts: [...parts, ...parts]}), /distinct IDs/);
});
