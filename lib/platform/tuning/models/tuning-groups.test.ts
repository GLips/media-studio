import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tuningGroups } from './tuning-groups.ts';
import { directablePart } from './tuning-object.ts';
import { numberKnob } from './tuning-knobs.ts';

test('a grouped control inherits its passage and belongs to one group', () => {
  const energy = numberKnob('energy', { label: 'Strength', min: 0, max: 10, initial: 5 });
  const group = directablePart({ id: 'fault', label: 'Opening glitch', properties: [energy], placements: [{ target: 'Station signal' }] });
  const { objects, groups, knobs } = tuningGroups([group]);
  assert.strictEqual(objects[0].properties[0], knobs[0]);
  assert.strictEqual(groups[0].knobs[0], knobs[0]);
  assert.deepEqual(knobs[0].placements, group.placements);
  assert.throws(() => tuningGroups([group, { ...group, id: 'second' }]), /exactly one/);
  assert.throws(() => tuningGroups([group, group]), /Duplicate tuning group/);
});
