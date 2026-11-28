import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ActingFrameMark } from '#lib/picture/film/models/acting-marks.ts';
import { playblastActorTakes } from './playblast-exposures.ts';

const VIDEO = { width: 1920, height: 1080 };
const mark = (frame: number, exposure: string, more: Partial<ActingFrameMark> = {}): ActingFrameMark => ({
  actor: 'clapper', stage: 's1', exposure, frame, parts: { 'glove-left': [frame, 100] }, box: { x: 900, y: 400, w: 100, h: 200 }, ...more,
});

test('a run of frames holding one drawing is one exposure, and the drawing coming back after another is a new one', () => {
  const marks = [mark(12, 'b'), mark(10, 'a'), mark(11, 'a'), mark(13, 'a'), mark(14, 'a')];
  const [take] = playblastActorTakes(marks, VIDEO);
  assert.deepEqual(take.exposures.map(({ exposure, from, to }) => ({ exposure, from, to })), [
    { exposure: 'a', from: 10, to: 11 }, { exposure: 'b', from: 12, to: 12 }, { exposure: 'a', from: 13, to: 14 },
  ]);
  assert.deepEqual(take.exposures[0].parts['glove-left'], [[10, 100], [11, 100]]);
});

test('a frame drawn again counts once, and failures any frame of an exposure reports are listed once', () => {
  const finding = { part: 'glove-left', text: 'stretch 1.9', severity: 'error' } as const;
  const marks = [mark(10, 'a', { failures: [finding] }), mark(11, 'a', { failures: [finding] }), mark(11, 'a', { failures: [finding] })];
  const [take] = playblastActorTakes(marks, VIDEO);
  assert.equal(take.exposures.length, 1);
  assert.deepEqual(take.exposures[0].failures, [finding]);
  assert.equal(take.exposures[0].parts['glove-left'].length, 2);
});

test('the crop holds every frame\'s bounds with a margin, kept within the video', () => {
  const marks = [mark(1, 'a', { box: { x: 10, y: 900, w: 100, h: 150 } }), mark(2, 'a', { box: { x: 300, y: 950, w: 100, h: 120 } })];
  const [{ crop }] = playblastActorTakes(marks, VIDEO);
  assert.deepEqual({ x: crop.x, bottom: crop.y + crop.h }, { x: 0, bottom: 1080 });
  assert.ok(crop.x + crop.w > 400 && crop.y < 900);
});

test('one actor on two stages (a crossfade) is two takes', () => {
  const takes = playblastActorTakes([mark(10, 'a'), mark(10, 'a', { stage: 's2' }), mark(11, 'a', { stage: 's2' })], VIDEO);
  assert.deepEqual(takes.map((take) => take.exposures.map(({ from, to }) => [from, to])), [[[10, 10]], [[10, 11]]]);
});
