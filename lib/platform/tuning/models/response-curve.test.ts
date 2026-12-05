import assert from 'node:assert/strict';
import { test } from 'node:test';
import { responseCurveAt, responseCurveKnob } from './response-curve.ts';
import { canonicalTuningValues } from './tuning-values.ts';

test('three authored tangents exactly preserve a two-stage accelerating and coasting motion', () => {
  const crest = .27;
  const curve = { mass: .86, points: [{ x: 0, y: 0, slope: 0 }, { x: crest, y: crest, slope: 2 }, { x: 1, y: 1, slope: 0 }] };
  const knob = responseCurveKnob('hinge', { label: 'Hinge', initial: curve });
  assert.deepEqual(canonicalTuningValues([knob], { hinge: curve }), { hinge: curve });
  for (let i = 0; i <= 100; i++) {
    const t = i / 100, expected = t < crest ? t ** 2 / crest : 1 - (1 - t) ** 2 / (1 - crest);
    assert.ok(Math.abs(responseCurveAt(curve, t) - expected) < 1e-12);
  }
});

test('an unevenly timed reversal passes through each point and stays within both neighbors', () => {
  const curve = { points: [{ x: 0, y: .3 }, { x: .011, y: 1 }, { x: .8, y: 0 }, { x: 1, y: .4 }] };
  const knob = responseCurveKnob('response', { label: 'Motion', initial: curve });
  for (const [i, p] of curve.points.entries()) {
    assert.equal(responseCurveAt(curve, p.x), p.y);
    const next = curve.points[i + 1];
    if (!next) continue;
    for (let n = 1; n < 20; n++) {
      const y = responseCurveAt(curve, p.x + n / 20 * (next.x - p.x));
      assert.ok(y >= Math.min(p.y, next.y) && y <= Math.max(p.y, next.y));
    }
  }
  assert.equal(knob.editor.validate({ points: [...curve.points, curve.points[0]] }), false);
  assert.equal(knob.editor.validate({ points: [{ x: 0, y: .5 }, { x: .8, y: 1 }] }), false);
  assert.equal(knob.editor.validate({ points: [{ x: 0, y: .5, slope: Infinity }, { x: 1, y: 1 }] }), false);
});
