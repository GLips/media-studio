import assert from 'node:assert/strict';
import { test } from 'node:test';
import { musicReelTuning, musicReelTuningRound } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
import type { TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { tuningLaneAt, tuningBeatLength, tuningHoldDelta, tuningJoin, tuningMagnetAt, tuningNudge, tuningReferenceTicks, type TuningClock } from './tuning-lane-clock.ts';

const { current } = musicReelTuningRound;
const resolve = (values: TuningValues) => musicReelTuning.resolve(current.round.subject, values);
const clock = resolve(current.values);
const [hold, move] = clock.lanes;

test('timing joins audition the edited edge and short curve joins cover the entire move', () => {
  assert.deepEqual(tuningJoin(clock, hold, 65, false), { from: 75, end: 105, park: 90, loop: false });
  assert.deepEqual(tuningJoin(clock, move, 94, true), { from: 75, end: 112, park: 90, loop: true });
});

test('a disjoint lane replays the occurrence under the playhead', () => {
  const lane = { ...move, intervals: [{ from: 1, end: 8 }, { from: 169, end: 176 }] };
  assert.deepEqual(tuningJoin(clock, lane, 172, false), { from: 154, end: 179, park: 169, loop: false });
  assert.deepEqual(tuningJoin(clock, lane, 2, false), { from: 0, end: 22, park: 1, loop: false });
});

test('fitted beats and frame steps use the actual inverse, including a coarse authored grid', () => {
  assert.equal(tuningBeatLength(clock, 90), 15);
  assert.equal(tuningNudge(clock, resolve, hold.id, 90, -1).frame, 89);
  const coarse = { ...clock, moveEdge: (id: string, frame: number) => clock.moveEdge(id, Math.round(frame / 15) * 15) };
  assert.equal(tuningNudge(coarse, resolve, hold.id, 90, 1).frame, 105);
  assert.equal(tuningNudge(coarse, resolve, hold.id, 60, -1).frame, 60);
  assert.equal(tuningHoldDelta(98, 90, hold, 30, 15), 'Hold +0.53 beat · +0.27 s');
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
