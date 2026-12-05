import assert from 'node:assert/strict';
import { test } from 'node:test';
import { musicReelTuning as reel, musicReelTuningRound as round } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
import type { TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { tuningStrideControls } from './tuning-stride-controls.ts';

const initial = round.current.values;
const resolve = (values: TuningValues) => reel.resolve(round.current.round.subject, values);

test('repeated earlier strides retain the deliberate two frames and back off one', () => {
  const clock = resolve(initial);
  const knob = reel.knobs.find(k => k.editor.view === 'timing')!;
  const from = clock.lanes.find(l => l.id === knob.id)!.grip!.frame;
  const ruler = { id: knob.id, from: initial, to: clock.moveEdge(knob.id, from - 2) };
  let values = ruler.to;
  for (const frame of [from - 4, from - 6]) {
    const [further] = tuningStrideControls(ruler, knob, values, resolve)!;
    assert.equal(further.label, 'Another 0.07 s earlier');
    assert.equal(further.frame, frame);
    values = further.values;
  }
  const [, back] = tuningStrideControls(ruler, knob, values, resolve)!;
  assert.equal(back.label, 'Halfway back');
  assert.equal(back.frame, from - 5);
});

test('scale repeat describes the actual increment and names the limit when reached', () => {
  const knob = reel.knobs.find(k => k.unit === '×')!;
  const ruler = { id: knob.id, from: initial, to: { ...initial, [knob.id]: 1.05 } };
  const [further] = tuningStrideControls(ruler, knob, ruler.to, resolve)!;
  assert.equal(further.label, 'Another 5% larger');
  const [limit, back] = tuningStrideControls(ruler, knob, { ...initial, [knob.id]: 1.5 }, resolve)!;
  assert.equal(limit.disabled, true);
  assert.equal(limit.label, 'Maximum · 1.5×');
  assert.equal(back.disabled, false);
});
