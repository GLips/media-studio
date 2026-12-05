import assert from 'node:assert/strict';
import { test } from 'node:test';
import { numberKnob } from '#lib/platform/tuning/models/tuning-knobs.ts';
import { musicReelTuning, musicReelTuningRound } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
import { TuningPictureGesture, type TuningGripInput } from './tuning-picture-gesture.ts';

function pictureGesture(pointer?: { id: number; x: number; y: number; width: number; height: number }) {
  const { values, round } = musicReelTuningRound.current;
  const resolved = musicReelTuning.resolve(round.subject, values);
  const grip = resolved.grips(100)[0];
  const knob = musicReelTuning.knobs.find(k => k.id === grip.knob);
  assert.ok(knob);
  const clock = { frame: 100, playing: true };
  let shown = values, saved = 0, cancelled = 0, resolvedCount = 0, previewed = 0;
  const input: TuningGripInput = {
    resolved: { moveGrip(...args) { resolvedCount++; return resolved.moveGrip(...args); } },
    frame: clock.frame, values, grip, knob, sourceSize: { width: 1920, height: 1080 },
    onBegin() { clock.playing = false; },
    onPreview(v) { previewed++; shown = v; },
    onLand(v) { saved++; shown = v; },
    onCancel() { cancelled++; shown = values; clock.playing = true; },
  };
  const ticks = new Map<number, () => void>();
  const gesture = new TuningPictureGesture(input, pointer, {
    schedule(fn) { ticks.set(1, fn); return 1; },
    cancel(id) { ticks.delete(id); },
  });
  const flush = () => { const cb = ticks.get(1); ticks.clear(); cb?.(); };
  const read = () => ({ size: shown[knob.id], ...clock, saved, cancelled, resolvedCount, previewed });
  return { gesture, read, flush, knob };
}

test('Escape and unexpected capture loss restore the gesture-start picture and transport, discarding pending work', () => {
  const { gesture, read, flush } = pictureGesture({ id: 1, x: 10, y: 20, width: 640, height: 360 });
  gesture.move(1, 30, 20, 1);
  gesture.move(1, 50, 20, 1);
  assert.equal(read().resolvedCount, 0);
  flush();
  assert.equal(read().size, 1.2);
  gesture.move(1, 70, 20, 0.25);
  gesture.finish(false);
  flush();
  gesture.finish(true);
  assert.deepEqual(read(), { size: 1, frame: 100, playing: true, saved: 0, cancelled: 1, resolvedCount: 1, previewed: 1 });
});

test('a changed modifier applies to the next displacement only, against the frozen inverse', () => {
  const { gesture, read, flush } = pictureGesture({ id: 1, x: 0, y: 0, width: 640, height: 360 });
  gesture.move(1, 20, 0, 1);
  flush();
  gesture.move(1, 60, 0, 0.25);
  flush();
  assert.equal(read().size, 1.15);
  gesture.move(1, 65, 0, 4);
  gesture.finish(true);
  assert.equal(read().size, 1.25);
  assert.equal(read().saved, 1);
  assert.equal(read().frame, 100);
});

test('keyboard repeat previews the authored step and lands once, including at a bound', () => {
  const { gesture, read, flush } = pictureGesture();
  gesture.nudge(0, 1, 1);
  gesture.nudge(1, 0, 1);
  flush();
  assert.equal(read().size, 1.05);
  gesture.nudge(1, 0, 1);
  flush();
  assert.equal(read().size, 1.1);
  gesture.nudge(1, 0, 10);
  gesture.finish(true);
  gesture.finish(true);
  assert.equal(read().size, 1.5);
  assert.equal(read().saved, 1);
});

test('a free position uses one source pixel per arrow, ten per accelerated arrow', () => {
  const knob = numberKnob('caption.x', { label: 'Caption baseline', min: 0, max: 500, initial: 150 });
  let landed = -1;
  const gesture = new TuningPictureGesture({
    values: { [knob.id]: 150 }, knob, frame: 17, sourceSize: { width: 500, height: 300 },
    grip: { at: { x: 0, y: 0.5 }, target: 'caption', axis: 'x', knob: knob.id },
    resolved: { moveGrip: (_grip, _frame, from, to) => ({ [knob.id]: 150 + 500 * (to.x - from.x) }) },
    onBegin() {}, onCancel() {}, onPreview() {}, onLand(v) { const n = v[knob.id]; assert.equal(typeof n, 'number'); landed = Number(n); },
  }, undefined, { schedule: () => 1, cancel() {} });
  gesture.nudge(-1, 0, 1);
  gesture.nudge(1, 0, 10);
  gesture.finish(true);
  assert.equal(landed, 159);
});
