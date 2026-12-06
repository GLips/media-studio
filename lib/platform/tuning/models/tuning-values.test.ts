import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTuningCurve, tuningCurveAt } from './tuning-curve.ts';
import { choiceKnob, numberKnob } from './tuning-knobs.ts';
import { musicReelTuning, musicReelTuningRound } from './tuning-music-reel-fixture.ts';
import { tuningStrideValue } from './tuning-stride.ts';
import { canonicalTuningValues, tuningSnapshotDigest } from './tuning-values.ts';

const { current } = musicReelTuningRound;

test('landed values round-trip through the reel and reject invalid writes', () => {
  const { knobs, presets } = musicReelTuning;
  const saved: unknown = JSON.parse(JSON.stringify(presets[0].values));
  assert.deepStrictEqual(saved, presets[0].values);
  const restored = canonicalTuningValues(knobs, saved);
  const at = (values: typeof restored) => musicReelTuning.resolve(current.round.subject, values).piece.progress(92);
  assert.ok(at(restored) > at(current.values));
  assert.throws(() => canonicalTuningValues(knobs, {}), /Missing/);
  assert.throws(() => canonicalTuningValues(knobs, { ...restored, another: 1 }), /Unknown/);
  assert.throws(() => canonicalTuningValues(knobs, { ...restored, 'turn.arrivalSnap': 0.43 }), /Invalid/);
  assert.throws(() => canonicalTuningValues(knobs, { ...restored, 'turn.ease': { x1: 1, y1: 0, x2: 0, y2: 1 } }), /Invalid/);
  assert.throws(() => numberKnob('bad', { label: 'Bad default', initial: Infinity, min: 0, max: 1 }), /initial/);
  const choice = choiceKnob('paper', { label: 'Paper', initial: 'cream', choices: ['cream', 'white'] });
  assert.equal(choice.editor.validate(false), false);
});

test('snapshot digest ignores insertion order, including nested curve coordinates', () => {
  const first = { ...current, values: { ease: { x1: 0, x2: 1, y1: 0, y2: 1 }, size: 1 } };
  const second = { ...current, values: { size: 1, ease: { y2: 1, y1: 0, x2: 1, x1: 0 } } };
  assert.equal(tuningSnapshotDigest(first), tuningSnapshotDigest(second));
  assert.notEqual(tuningSnapshotDigest(first), tuningSnapshotDigest({ ...second, revision: 1 }));
});

const original = (x: number) => x * x;

test('saved cubic settings preserve the authored ease and out-of-range displacement', () => {
  const overshoot = { x1: .2, y1: 2, x2: .8, y2: 2 };
  assert.ok(isTuningCurve(overshoot));
  assert.ok(tuningCurveAt(overshoot, .5, original) > 1);
  assert.equal(isTuningCurve({ ...overshoot, x1: .9 }), false);
  // x(t) = t³, y(t) = t. At x = 1/8, y must be 1/2.
  assert.ok(Math.abs(tuningCurveAt({ x1: 0, x2: 0, y1: 1 / 3, y2: 2 / 3 }, 0.125, original) - 0.5) < 1e-9);
  assert.equal(tuningCurveAt('original', 0.5, original), 0.25);
});

test('Further repeats the signed stride and Back off returns toward the grab point by a legal step', () => {
  const gesture = { from: 12, to: 10 }, grid = { min: 5, max: 15, step: 1 };
  assert.equal(tuningStrideValue('further', 10, gesture, grid), 8);
  assert.equal(tuningStrideValue('further', 8, gesture, grid), 6);
  assert.equal(tuningStrideValue('further', 6, gesture, grid), 5);
  assert.equal(tuningStrideValue('back-off', 10, gesture, grid), 11);
  assert.equal(tuningStrideValue('back-off', 11, gesture, grid), 12);
});
