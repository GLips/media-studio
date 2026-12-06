import { by, performance, toward } from '#lib/platform/tuning/models/move.ts';
import { perceptualSpring } from '#lib/picture/motion/models/motion.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineLookCatalog } from '#lib/paint/techniques/models/look-catalog.ts';
import { beatSpan, defineTimeline, fixedSpan, tempoGrid } from '#lib/timing/timeline/models/timeline.ts';
import { defineCueCharacter } from './cue-character.ts';
import { compileCueScore } from './cue-tracks.ts';

// 30 fps. Scene `a` is fixed, 4 s, with cues; scene `b` is 8 beats at 120 BPM, 4 beats a bar, right after it.

const smooth = (p: number) => p < .5 ? 4 * p ** 3 : 1 - 4 * (1 - p) ** 3;
const timeline = defineTimeline({
  grid: tempoGrid(120),
  scenes: { a: fixedSpan(4, { cues: { go: 1, hit: 2 } }), b: beatSpan(8) },
});
const a = timeline.clock('a'), b = timeline.clock('b');

const spring03 = perceptualSpring(.4, .3), spring05 = perceptualSpring(.5, .5);
const puppet = defineCueCharacter(
  { arm: { angle: 0, hand: 'open' }, face: { smile: 0 }, gaze: [0, 0] as readonly [number, number] },
  {
    poses: { up: { arm: { angle: 90, hand: 'fist' } }, down: { arm: { angle: -90, hand: 'open' } } },
    expressions: { grin: { face: { smile: 1 } } },
    sliders: { smile: { path: 'face.smile', min: 0, max: 1 } },
    moves: {
      swing: { writes: ['arm.angle'], seconds: 1, markers: { hit: 0.5 }, build: (entry) => (s) => ({ arm: { angle: entry.arm.angle + 100 * s } }) },
      sway: { writes: ['gaze'], build: () => (s) => ({ gaze: [Math.sin(s), 0] }) },
    },
  },
);
const looks = defineLookCatalog({
  toon: { palettes: ['brand', 'night'], sampling: 'live' },
  paint: { palettes: ['warm', 'cool'], sampling: { fps: 10 } },
});
const cast = { character: puppet, looks, camera: { turn: 0 } };

test('a frame is the same whichever order frames are sampled in, and from a fresh compile', () => {
  const rows = () => compileCueScore(a, cast, [
    { at: { cue: 'go' }, duration: 0.5 * a.fps, ease: smooth, to: { pose: 'up' } },
    { at: { cue: 'go' }, duration: 0, to: { move: { name: 'sway' }, look: 'paint' } },
    { at: { cue: 'hit' }, duration: 0, to: { move: { name: 'swing', align: 'hit', rate: 2, end: { return: 6 } } } },
    { at: { cue: 'hit', offset: 0.1 * a.fps }, duration: spring03.settled * a.fps, ease: p => spring03(p * spring03.settled), to: { expression: 'grin', palette: { look: 'paint', name: 'cool' } } },
    { at: { cue: 'go', offset: 0 }, duration: 3 * a.fps, to: { camera: { turn: 30 } } },
  ]);
  const times = Array.from({ length: 121 }, (_, k) => k / 30 - 0.1);
  const forward = rows(), backward = rows(), shuffled = rows();
  const expected = times.map((t) => forward.sample(t));
  assert.deepEqual(times.toReversed().map((t) => backward.sample(t)).toReversed(), expected);
  const order = times.map((_, k) => (k * 37) % times.length);
  const seen = new Map(order.map((k) => [k, shuffled.sample(times[k])]));
  assert.deepEqual(times.map((_, k) => seen.get(k)), expected);
  assert.deepEqual(times.map((t) => rows().sample(t)), expected);
});

test('a move aligned on its marker lands it on the cue, plays only its own controls, and returns what no later row took', () => {
  const score = compileCueScore(a, cast, [
    { at: { cue: 'go' }, duration: 0, to: { pose: 'up' } },
    // Rate 2: the 1 s swing takes 0.5 s, its hit 0.25 s in, so it begins at 1.75 s and ends at 2.25 s.
    { at: { cue: 'hit' }, duration: 0, to: { move: { name: 'swing', align: 'hit', rate: 2, end: { return: 0 } } } },
    { at: { cue: 'hit', offset: 0.1 * a.fps }, duration: 0, to: { expression: 'grin' } },
  ]);
  assert.equal(score.sample(1.74).character.arm.angle, 90);
  assert.equal(score.sample(2).character.arm.angle, 90 + 100 * 0.5);
  assert.equal(score.sample(2).character.arm.hand, 'fist');
  assert.equal(score.sample(2.2).character.face.smile, 1);
  assert.equal(score.sample(2.3).character.arm.angle, 90);
  // A pose taken mid-move keeps its control: the return hands back only what nobody took.
  const taken = compileCueScore(a, cast, [
    { at: { cue: 'hit' }, duration: 0, to: { move: { name: 'swing', align: 'hit', rate: 2, end: { return: 0 } } } },
    { at: { cue: 'hit', offset: 0.1 * a.fps }, duration: 0, to: { pose: 'down' } },
  ]);
  assert.equal(taken.sample(3).character.arm.angle, -90);
});

test('a discrete control switches on arrival while the specified spring easing overshoots and settles', () => {
  const springy = compileCueScore(a, cast, [{ at: { cue: 'go' }, duration: spring05.settled * a.fps, ease: p => spring05(p * spring05.settled), to: { pose: 'up' } }]);
  const frames = Array.from({ length: 120 }, (_, k) => springy.sample(1 + k / 60).character.arm);
  const switched = frames.findIndex((arm) => arm.hand === 'fist');
  assert.ok(switched > 0 && frames[switched].angle >= 0.98 * 90 - 1e-9, 'switches as the arm arrives');
  assert.ok(frames.slice(switched).every((arm) => arm.hand === 'fist'));
  assert.ok(frames.some((arm) => arm.angle > 90) && frames.some((arm, i) => frames[i - 1]?.angle > 0.98 * 90 && arm.angle < 0.98 * 90), 'it overshoots and swings back under');
  assert.equal(frames.at(-1)!.angle, 90);
});

test('a held look draws the character and where it stands at its drawing times, from its own cut, while the camera stays live', () => {
  const score = compileCueScore(a, cast, [
    { at: { cue: 'go' }, duration: a.fps, to: { look: 'paint', pose: 'up', position: [10, 0, 0] } },
    { at: { cue: 'go' }, duration: a.fps, to: { camera: { turn: 30 } } },
    { at: { cue: 'hit' }, duration: 0, to: { look: 'toon', palette: 'night' } },
  ]);
  const mid = score.sample(1.27);
  assert.deepEqual([mid.look, mid.palette, mid.drawing, mid.drawingTime], ['paint', 'warm', 2, 1.2]);
  assert.ok(Math.abs(mid.character.arm.angle - 18) < 1e-9 && Math.abs(mid.camera.turn - 8.1) < 1e-9);
  assert.ok(Math.abs(mid.position[0] - 2) < 1e-9, 'a planted foot holds with its drawing');
  assert.deepEqual([score.sample(2).look, score.sample(2).palette, score.sample(2).drawing], ['toon', 'night', 0]);
  assert.throws(() => compileCueScore(a, cast, [{ at: { cue: 'go' }, duration: 0, to: { palette: { look: 'paint', name: 'cool' } } }]), /palette cool is paint's, but toon is showing/);
});

test('bars and beats land on the grid, and a score that names a cue twice or a cue its scene lacks fails to compile', () => {
  const score = compileCueScore(b, cast, [
    { at: b.beat(4) - b.from, duration: 0, to: { pose: 'up' } },
    { at: b.beat(2.5) - b.from, duration: 0, to: { expression: 'grin' } },
  ]);
  // Bar 2 beat 1 is beat 4, 2 s in; bar 1 beat 3 is 1 s in, and half a beat later is beat 2.5, on the frame the clock
  // rounds it to: 38, at 1.267 s.
  assert.deepEqual([score.sample(1.99).character.arm.angle, score.sample(2).character.arm.angle], [0, 90]);
  assert.deepEqual([score.sample(1.26).character.face.smile, score.sample(38 / 30).character.face.smile], [0, 1]);
  // An ease in beats may run on past the scene's cut, at the grid's pace.
  assert.equal(compileCueScore(b, cast, [{ at: b.beat(7) - b.from, duration: b.spb * b.fps * 2, ease: smooth, to: { pose: 'up' } }]).sample(3.5 + 1).character.arm.angle, 90);
  // A render reads frame 158 as 158 / 30 less b's start, a rounding error before the cue: it still lands there.
  assert.equal(score.sample(158 / 30 - 4).character.face.smile, 1);
  assert.throws(() => compileCueScore(a, cast, [{ at: { cue: 'go' }, duration: 0, to: { pose: 'up' } }, { at: { cue: 'go' }, duration: 0, to: { pose: 'down' } }]), /rows 1 and 2 both set character.arm.angle/);
  // @ts-expect-error 'stop' isn't one of scene a's cues
  assert.throws(() => compileCueScore(a, cast, [{ at: { cue: 'stop' }, duration: 0, to: { pose: 'up' } }]), /scene a has no cue stop/);
});

test('a palette cue preserves a held drawing until a look cue cuts it short', () => {
  const score = compileCueScore(a, cast, [
    { at: { cue: 'go', offset: -1.25 * a.fps }, duration: 0, to: { look: 'paint' } },
    { at: { cue: 'go', offset: 0.06 * a.fps }, duration: 0, to: { palette: { look: 'paint', name: 'cool' } } },
    { at: { cue: 'go', offset: 0.08 * a.fps }, duration: 0, to: { look: 'toon' } },
  ]);
  assert.equal(score.sample(-0.3).drawing, Math.floor((-0.3 + 1e-6) * a.fps));
  const held = score.drawings.at(1.05);
  assert.equal(score.sample(1.07).palette, 'cool');
  assert.deepEqual(score.drawings.at(1.07), held);
  assert.equal(score.sample(1.08).drawingTime, 1.08);
  assert.equal(score.drawings.at(1.08).index, 0);
  assert.notEqual(score.drawings.at(1.08).token, held.token);
});

test('catalog sampling and the live scene cadence reject invalid rates at construction', () => {
  for (const fps of [Infinity, NaN, 0, -1]) {
    assert.throws(() => defineLookCatalog({ paint: { sampling: { fps }, palettes: ['ink'] } }), /look paint: drawing fps must be finite and positive/);
    assert.throws(() => compileCueScore({ ...a, fps }, cast, []), /drawing fps must be finite and positive/);
  }
});

test('a choice sets a named value: a patch blends by its row, a move starts on its row\'s frame, reading the state it leaves and the frame rate', () => {
  const chooser = defineCueCharacter(puppet.initial, {
    ...puppet,
    choices: {
      look: { left: { gaze: [-1, 0] }, right: { gaze: [1, 0] } },
      // Steps through a passing drawing for one frame, then lands: how a glove inserts its breakdown cel.
      hand: { fist: { writes: ['arm.hand'], seconds: 1, build: (entry, fps) => (s) => ({ arm: { hand: s * fps < 1 ? `${entry.arm.hand}-to-fist` : 'fist' } }) } },
    },
  });
  const score = compileCueScore(a, { ...cast, character: chooser }, [
    { at: { cue: 'go' }, duration: 6, to: { set: { look: 'left', hand: 'fist' } } },
  ]);
  assert.ok(Math.abs(score.sample(1 + 3 / 30).character.gaze[0] + 0.5) < 1e-9, 'half way through its row\'s ease');
  assert.deepEqual([0, 1, 2].map((f) => score.sample(1 + f / 30).character.arm.hand), ['open-to-fist', 'fist', 'fist']);
  // A row's choice overrides its own pose on the controls both set.
  const posed = compileCueScore(a, { ...cast, character: chooser }, [{ at: { cue: 'go' }, duration: 0, to: { pose: 'down', set: { hand: 'fist' } } }]);
  assert.deepEqual([posed.sample(1).character.arm, posed.sample(1 + 1 / 30).character.arm.hand], [{ angle: -90, hand: 'open-to-fist' }, 'fist']);
  assert.throws(() => compileCueScore(a, { ...cast, character: chooser }, [
    // @ts-expect-error a choice takes only the values it declares
    { at: { cue: 'go' }, duration: 0, to: { set: { look: 'up' } } },
  ]), /look has no value up/);
});

const castWithTurn = { ...cast, character: { ...puppet, sliders: { yaw: { angular: true, path: 'arm.angle', min: -180, max: 180 } } } } as const;
const overshoot = (u: number) => u + 0.75 * Math.sin(Math.PI * u);

test('a one-way turn stays at its target when the row ease overshoots and comes back', () => {
  const goal = toward(90, 'increasing');
  const plain = performance(0, [{ at: 0, duration: 1, to: goal, ease: overshoot }]);
  const score = compileCueScore(a, castWithTurn, [{ at: 0, duration: a.fps, to: { set: { yaw: goal } }, ease: overshoot }]);
  for (const t of [.5, .75, 1]) {
    assert.equal(plain(t), 90);
    assert.equal(score.sample(t).character.arm.angle, plain(t));
  }
});

test('a held displacement lands from the entry of its delayed column', () => {
  const character = { ...castWithTurn.character, columns: { arm: { writes: ['arm'], on: 1, overlap: 3 } } } as const;
  const score = compileCueScore(a, { ...cast, character }, [
    { at: 0, duration: 30, to: { set: { yaw: by(90) } } },
    { at: 15, duration: 10, to: { set: { yaw: by(90) } }, on: 'hold' },
  ]);
  // The first turn is three frames late. It has advanced 36° when the held cel cuts in on frame 15.
  assert.deepEqual([3, 14, 15, 25].map(f => score.sample(f / a.fps).character.arm.angle), [0, 33, 126, 126]);
});

test('a retimed angular move carries its attached reaction and the interrupted joint keeps its incoming velocity', () => {
  const take = (offset: number) => compileCueScore(a, castWithTurn, [
    { id: 'turn', at: { cue: 'go', offset }, duration: 30, to: { set: { yaw: by(360) } } },
    { at: { move: 'turn', edge: 'start', offset: 15 }, duration: 10, to: { set: { yaw: toward(240, 'increasing') } } },
    { at: { move: 'turn', edge: 'end', offset: 3 }, duration: 0, to: { expression: 'grin' } },
  ]);
  for (const offset of [0, 7]) {
    const r = take(offset), half = 1 + (15 + offset) / a.fps, dt = 1e-5;
    const yaw = (s: number) => r.sample(s).character.arm.angle;
    assert.ok(Math.abs(yaw(half) - 180) < 1e-8);
    assert.ok(Math.abs((yaw(half + dt) - yaw(half)) / dt - (yaw(half) - yaw(half - dt)) / dt) < 1);
    assert.equal(yaw(half + .5), 240);
    const react = 1 + (33 + offset) / a.fps;
    assert.equal(r.sample(react - 1 / a.fps).character.face.smile, 0);
    assert.equal(r.sample(react).character.face.smile, 1);
  }
});
