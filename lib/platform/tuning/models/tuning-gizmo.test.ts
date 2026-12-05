import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineTuningGizmo } from './tuning-gizmo.ts';
import { defineTuningKnob } from './tuning-knobs.ts';

test('a projected grip preserves other controls and validates the project domain at release', () => {
  const knob = defineTuningKnob('paper', { label: 'Paper', initial: 'cream' }, {
    view: 'custom', validate: (value): value is string => value === 'cream' || value === 'ochre',
  });
  const at = { x: 0.4, y: 0.2 };
  const region = { ...at, width: 0.05, height: 0.05 };
  const tool = defineTuningGizmo(knob, { paper: 'cream', scale: 2 }, {
    target: 'label', axis: 'x', label: 'Change paper', project: frame => frame === 1 ? { at, region } : null,
    move: (_, from, to) => to.x > from.x ? 'ochre' : 'invalid',
  });
  const [grip] = tool.grips(1);
  assert.deepEqual(tool.grips(2), []);
  assert.equal(tool.region('elsewhere', 1), null);
  assert.deepEqual(tool.region('label', 1), region);
  assert.deepEqual(tool.moveGrip(grip, 1, at, { x: 0.5, y: 0.2 }), { scale: 2, paper: 'ochre' });
  assert.throws(() => tool.moveGrip(grip, 1, at, at), /Invalid gesture value/);
});
