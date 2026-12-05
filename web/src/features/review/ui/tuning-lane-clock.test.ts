import assert from 'node:assert/strict';
import { test } from 'node:test';
import { musicReelTuning, musicReelTuningRound } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
import type { TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { beatDrag, beatKnob, performanceLane } from '#lib/platform/tuning/models/tuning-performance.ts';
import { moveTuningGrip, adjacentTuningEdit, tuningEditFrames, tuningLaneAt, visibleTuningTracks, tuningBeatLength, tuningMagnetAt, tuningNudge, tuningReferenceTicks, type TuningClock } from './tuning-lane-clock.ts';

const { current } = musicReelTuningRound;
const resolve = (values: TuningValues) => musicReelTuning.resolve(current.round.subject, values);
const clock = resolve(current.values);
const [hold] = clock.lanes;

test('fitted beats and frame steps use the actual inverse, including a coarse authored grid', () => {
  assert.equal(tuningBeatLength(clock, 90), 15);
  assert.equal(tuningNudge(clock, resolve, hold.id, 90, -1).frame, 89);
  const coarse = { ...clock, moveEdge: (id: string, frame: number) => clock.moveEdge(id, Math.round(frame / 15) * 15) };
  assert.equal(tuningNudge(coarse, resolve, hold.id, 90, 1).frame, 105);
  assert.equal(tuningNudge(coarse, resolve, hold.id, 60, -1).frame, 60);
});

test('snap release uses screen pixels, excludes moving descendants and prioritizes coincident cues', () => {
  const refs = (values: TuningValues): TuningClock => {
    const model = resolve(values), edge = model.lanes[0].grip?.frame ?? 0;
    return { ...model, magnets: [...model.magnets, { kind: 'cue', frame: edge, label: 'reveal' }, { kind: 'word', frame: edge + 1, label: 'moving' },
      { kind: 'word', frame: 75, label: 'there' }, { kind: 'cue', frame: 75, label: 'cut' }] };
  };
  const ticks = tuningReferenceTicks(refs(current.values), refs, hold.id, 90);
  assert.equal(ticks.some(t => t.label === 'reveal' || t.label === 'moving'), false);
  const held = tuningMagnetAt(76.5, 4, ticks);
  assert.equal(held?.label, 'cut');
  assert.equal(tuningMagnetAt(77.5, 4, ticks, held)?.label, 'cut');
  assert.equal(tuningMagnetAt(77.6, 4, ticks, held), undefined);
});

test('the timeline and the inspector share seekable runs for overlapping, disjoint and collapsed placements', () => {
  const knob = musicReelTuning.knobs[0];
  const lane = { id: knob.id, intervals: [{ from: 60, end: 60 }, { from: 4, end: 20 }, { from: 10, end: 25 }] };
  assert.deepEqual(tuningLaneAt(knob, { ...clock, lanes: [lane] }).intervals, [{ from: 4, end: 25 }, { from: 60, end: 61 }]);
  assert.deepEqual(tuningLaneAt(knob, { ...clock, lanes: [] }).intervals, [{ from: 0, end: clock.frames }]);
});

test('authored picture and sound lead the visible reference tracks and disappear past the cut', () => {
  const signal = { label: 'Signal', intervals: [{ label: 'Wire', from: 0, end: 4 }] };
  const pickup = { label: 'Pickup', intervals: [{ label: 'Sax', from: 2, end: 5 }] };
  const beats = { label: 'Beats', intervals: [{ label: '1', from: 0, end: 5 }, { label: '2', from: 5, end: 10 }] };
  const view = (from: number) => visibleTuningTracks([signal, pickup], [beats], from, from + 2);
  assert.deepEqual(view(2).map(row => row.label), ['Signal', 'Pickup', 'Beats']);
  assert.deepEqual(view(5), [{ label: 'Beats', project: false, intervals: [beats.intervals[1]] }]);
});

test('edit navigation lands once on coincident cuts and skips decorative beats, words and end-exclusive overflow', () => {
  const sample = {
    ...clock, frames: 60, magnets: [{kind: 'cue' as const, frame: 12, label: 'Hit'}, {kind: 'beat' as const, frame: 5, label: '2'}],
    tracks: [{label: 'Sound', intervals: [{label: 'Attack', from: 12, end: 18}]}],
  };
  const edits = tuningEditFrames(sample, {label: 'Scenes', intervals: [{from: 0, end: 30, label: 'Open'}, {from: 30, end: 60, label: 'Cut'}]});
  assert.deepEqual(edits, [0, 12, 18, 30, 59]);
  assert.equal(adjacentTuningEdit(edits, 12, 1), 18);
  assert.equal(adjacentTuningEdit(edits, 12, -1), 0);
  assert.equal(adjacentTuningEdit(edits, 0, -1), undefined);
});

test('grabbing a causal beat preserves the original sub-frame value until the marker moves; nudges cross its grid', () => {
  const knob = beatKnob('slip', { label: 'Slip', min: .1, max: .9, step: .05, initial: .45 });
  function candidate(values: TuningValues): TuningClock {
    const offset = values.slip;
    if (typeof offset !== 'number') throw new Error('Expected a threshold');
    return { ...clock, performances: [performanceLane({ id: 'roof', label: 'The slip', beats: [{
      id: 'slip', label: 'Slip', frame: 10 + Math.round(70 * offset), drag: beatDrag(knob, frame => (frame - 10) / 70),
    }] })] };
  }
  const values = { slip: .45, credit: 21 };
  const marker = { performance: 'roof', beat: 'slip', values };
  const captured = candidate(values);
  assert.equal(moveTuningGrip(captured, 'slip', 42, marker), values);
  const next = tuningNudge(captured, candidate, 'slip', 42, 1, marker);
  assert.deepEqual(next, { frame: 45, values: { slip: .5, credit: 21 } });
  assert.ok(tuningEditFrames(captured).includes(42));
});
