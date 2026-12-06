import assert from 'node:assert/strict';
import { test } from 'node:test';
import { musicReelTuning as reel, musicReelTuningRound as round } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
import { restoreTuningControls, tuningControlsDiffer, tuningGroupSpans } from './tuning-inspector-controls.ts';

test('resetting a group restores its opening or baked take while retaining unrelated edits', () => {
  const subject = [reel.knobs[0], reel.knobs[2]];
  const baked = round.original.values;
  const loaded = { ...baked, 'turn.reveal': 1 };
  const current = { ...loaded, 'turn.reveal': 3, 'turn.panelSize': 1.5, 'turn.arrivalSnap': 0.7 };
  assert.deepEqual(restoreTuningControls(current, loaded, subject), { ...loaded, 'turn.arrivalSnap': 0.7 });
  assert.deepEqual(restoreTuningControls(current, baked, [subject[0]]), { ...current, 'turn.reveal': baked['turn.reveal'] });
  assert.equal(tuningControlsDiffer(baked, loaded, subject), true);
  const curve = { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] };
  const savedCurve = { points: [{ y: 0, x: 0 }, { y: 1, x: 1 }] };
  assert.equal(tuningControlsDiffer({ 'turn.ease': curve }, { 'turn.ease': savedCurve }, [reel.knobs[1]]), false);
});

test('a group shows one jump per distinct passage even when fields overlap', () => {
  assert.deepEqual(tuningGroupSpans([
    { id: 'speed', intervals: [{ from: 40, end: 60 }, { from: 4, end: 10 }] },
    { id: 'weight', intervals: [{ from: 8, end: 12 }, { from: 12, end: 17 }] },
  ]), [{ from: 4, end: 17 }, { from: 40, end: 60 }]);
});
