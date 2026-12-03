import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineLookCatalog } from '#lib/paint/techniques/models/look-catalog.ts';
import { defineTimeline, fixedSpan, tempoGrid } from '#lib/timing/timeline/models/timeline.ts';
import { cueAnticipationMove } from './cue-acting-moves.ts';
import { defineCueCharacter } from './cue-character.ts';
import { compileCueScore } from './cue-tracks.ts';

// 30 fps; scene `a` is 4 s, `go` on frame 30 and `hit` on frame 60.
const a = defineTimeline({ grid: tempoGrid(120), scenes: { a: fixedSpan(4, { cues: { go: 1, hit: 2 } }) } }).clock('a');
const frame = (n: number) => n / 30;
const close = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, not ${expected}`);

// The body and arm on twos, carrying the root; gaze on ones two drawings behind; the glove's shape held per cell.
const puppet = defineCueCharacter(
  { body: { lean: 0 }, arm: { angle: 0, hand: 'open' }, face: { smile: 0, look: 0 } },
  {
    poses: {
      slump: { body: { lean: -10 }, arm: { angle: -30, hand: 'open' } },
      pass: { body: { lean: 0 }, arm: { angle: 60, hand: 'fist' } },
      up: { body: { lean: 10 }, arm: { angle: 90, hand: 'fist' } },
    },
    expressions: { notice: { face: { look: 1 } }, grin: { face: { smile: 1 } } },
    sliders: { look: { path: 'face.look', min: -1, max: 1 } },
    moves: { rise: cueAnticipationMove({ body: { lean: 10 } }, { windup: 0.2, strike: 0.1 }) },
    columns: {
      body: { writes: ['body', 'arm'], on: 2, root: true },
      gaze: { writes: ['face.look'], on: 1, overlap: 2 },
      glove: { writes: ['arm.hand'], on: 'hold' },
    },
  },
);
const cast = { character: puppet, looks: defineLookCatalog({ toon: { palettes: ['brand'], sampling: 'live' } }), camera: { turn: 0 } };
const linear = (frames: number) => ({ ease: { frames }, curve: 'linear' as const });

test('each column draws at its own rate from its cell\'s own frame, overlapping late unless a key kills it', () => {
  const score = compileCueScore(a, cast, [
    { at: { from: 'go', offset: { frames: 1 } }, pose: 'up', position: [6, 0, 0], camera: { turn: 30 }, by: linear(6) },
    { at: 'hit', expression: 'notice' },
    { at: 'hit', expression: 'grin', by: linear(6) },
    { at: { from: 'hit', offset: { frames: 10 } }, set: { look: -1 }, overlap: false },
  ]);
  // The key lands on frame 31 and the body steps on twos from there: 31, 33, 35.
  const at34 = score.sample(frame(34));
  close(score.sample(frame(32)).character.body.lean, 0, 'frame 32 still shows the drawing of 31');
  close(at34.character.body.lean, 10 * 2 / 6, 'frame 34 shows the drawing of 33');
  close(at34.position[0], 2, 'the root steps with the body');
  close(at34.camera.turn, 15, 'the camera stays live');
  // A held glove shows its cell's key from the cell's first frame, never mid-ease.
  assert.deepEqual([score.sample(frame(30)).character.arm.hand, score.sample(frame(31)).character.arm.hand], ['open', 'fist']);
  // Gaze lands two drawings (frames, on ones) after its cue; the smile, in no column, is live with the look.
  assert.deepEqual([score.sample(frame(61)).character.face.look, score.sample(frame(62)).character.face.look], [0, 1]);
  close(score.sample(frame(63)).character.face.smile, 0.5, 'an unclaimed control is drawn live');
  assert.deepEqual([score.sample(frame(69)).character.face.look, score.sample(frame(70)).character.face.look], [1, -1]);
  // A killed key a frame after a lagging one takes the control for good: the late landing it overtook never shows.
  const killed = compileCueScore(a, cast, [{ at: 'hit', expression: 'notice' }, { at: { from: 'hit', offset: { frames: 1 } }, set: { look: -1 }, overlap: false }]);
  assert.deepEqual([60, 61, 62, 90].map((n) => killed.sample(frame(n)).character.face.look), [0, -1, -1, -1]);
});

test('a breakdown keeps its proportional place between its keys as they move, and its drag parts hold the earlier key', () => {
  const sheet = (second: { from: 'hit'; offset: { seconds: number } } | 'hit') => compileCueScore(a, cast, [
    { at: 'go', pose: 'slump' },
    { breakdown: 'pass', bias: 0.3, drag: ['arm.angle'] },
    { at: second, pose: 'up' },
  ]);
  // From frame 30 to 60, 0.3 of the way is frame 39.
  const near = sheet('hit');
  assert.deepEqual([near.sample(frame(38)).character.body.lean, near.sample(frame(39)).character.body.lean], [-10, 0]);
  assert.deepEqual([near.sample(frame(39)).character.arm.hand, near.sample(frame(39)).character.arm.angle], ['fist', -30]);
  // The second key a second later: 0.3 of frames 30 to 90 is frame 48.
  const far = sheet({ from: 'hit', offset: { seconds: 1 } });
  assert.deepEqual([far.sample(frame(47)).character.body.lean, far.sample(frame(48)).character.body.lean], [-10, 0]);
  assert.throws(() => compileCueScore(a, cast, [
    { at: 'go', pose: 'slump' }, { breakdown: 'pass' }, { at: 'hit', pose: 'up' }, { at: { from: 'go', offset: { frames: 5 } }, pose: 'up' },
  ]), /row 2: breakdown pass sits between rows 1 and 3, but row 4's pose lands between them/);
  assert.throws(() => compileCueScore(a, cast, [{ at: 'go', pose: 'slump' }, { breakdown: 'pass', drag: ['face'] }, { at: 'hit', pose: 'up' }]), /sets nothing of face/);
});

test('an anticipation pulls back from where it is going, then lands on the cue it aligns on', () => {
  const score = compileCueScore(a, cast, [{ at: 'hit', move: { name: 'rise', align: 'hit' } }]);
  // It begins at frame 51; on twos its drawing of frame 57 is the windup's end, a quarter of the way back.
  close(score.sample(frame(57)).character.body.lean, -2.5, 'the windup');
  close(score.sample(frame(61)).character.body.lean, 10, 'the landing');
  // On a held column the move is one cell, drawn as it lands.
  const held = compileCueScore(a, { ...cast, character: { ...puppet, columns: { body: { writes: ['body'], on: 'hold' } } } }, [{ at: 'hit', move: { name: 'rise', align: 'hit' } }]);
  assert.deepEqual([50, 51, 90].map((n) => held.sample(frame(n)).character.body.lean), [0, 10, 10]);
});

test('a frame names the row behind each column\'s drawing, and when that drawing was taken', () => {
  const score = compileCueScore(a, cast, [
    { at: 'go', pose: 'up' },
    { at: 'hit', expression: 'notice' },
  ]);
  // Gaze overlaps two of its drawings, so row 2's cell at frame 60 lands on frame 62.
  const cells = (n: number) => Object.fromEntries(Object.entries(score.sample(frame(n)).columns).map(([column, { rowNumber, drawingTime }]) =>
    [column, [rowNumber, Math.round(drawingTime * 30)]]));
  assert.deepEqual(cells(45), { body: [1, 44], gaze: [null, 45], glove: [1, 30] });
  assert.deepEqual(cells(63).gaze, [2, 63]);
});

test('a column\'s drawing is an in-between while its key is blending in or a move plays it, and a key once it lands', () => {
  const score = compileCueScore(a, cast, [
    { at: 'go', pose: 'up', by: linear(6) },
    { at: 'hit', move: { name: 'rise', align: 'hit' } },
  ]);
  const inBetween = (n: number) => score.sample(frame(n)).columns.body.inBetween;
  // On twos, the ease from frame 30 is drawn at 30, 32 and 34 and lands at 36; the rise plays from 51 to 63.
  assert.deepEqual([28, 30, 34, 36, 50, 52, 63, 70].map(inBetween), [false, true, true, false, false, true, false, false]);
});

test('a shutter straddling a drawing change exposes the frame\'s own drawing whole, while the camera blurs', () => {
  const score = compileCueScore(a, cast, [
    { at: { from: 'go', offset: { frames: 1 } }, pose: 'up', position: [6, 0, 0], camera: { turn: 30 }, by: linear(6) },
  ]);
  // Frame 33 starts a body drawing; a 180° shutter centred on it opens a quarter frame before, during the drawing of 31.
  const frame33 = score.sample(frame(33)), opening = score.sample(frame(33), frame(33) - 1 / 120);
  assert.deepEqual([opening.character, opening.position, opening.drawingTime], [frame33.character, frame33.position, frame33.drawingTime - 1 / 120]);
  close(opening.camera.turn, frame33.camera.turn - 30 / 6 / 4, 'the camera a quarter frame back');
});
