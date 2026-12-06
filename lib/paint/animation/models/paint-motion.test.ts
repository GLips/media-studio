import { drawingSchedule } from '#lib/timing/drawings/models/drawing-schedule.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STAMP_BRUSH_UNMEASURED, stampLinearDynamics, type StampBrush } from '#lib/paint/brush/models/stamp-brush.ts';
import { STAMP_BRUSH_PROFILE_PROTOCOL, stampBrushEvenEdge, stampBrushProfileSettingsHash } from '#lib/paint/brush/models/stamp-brush-profile.ts';
import { stampRoundTipFootprint, stampTipSupportOf } from '#lib/paint/painting/models/stamp-tip-support.ts';
import { stampGroupSceneFromLayer } from '#lib/paint/painting/models/stamp-group-motion.ts';
import { compileStampPaintRecipe } from '#lib/paint/painting/models/stamp-paint-recipe-compile.ts';
import { stampPaintRecipe } from '#lib/paint/painting/models/stamp-paint-recipe.ts';
import type { StampGroupOptions, StampPaintEnvironment } from '#lib/paint/painting/models/stamp-paint-recipe-types.ts';
import { paintMoment } from '#lib/paint/painting/models/stamp-paint-frame-state.ts';
import type { StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import { bindPaintNode, type PaintMotion, type PaintMotionNode } from './paint-motion-compile.ts';
import { mixPaintNumbers } from './paint-value.ts';
import { motionCurves } from '#lib/picture/motion/models/motion.ts';
import { performance } from '#lib/platform/tuning/models/move.ts';
import type { PaintPoseClip } from './paint-motion-clips.ts';
import { paintMotionFrameAt } from './paint-motion-frame.ts';
import { buildPaintMotion, type PaintMotionBuild } from './paint-motion.ts';
import { paintGroupLaidReach } from './paint-motion-reach.ts';

const FLAT: StampPaintEnvironment = { paper: { color: '#ffffff' }, mixing: { kind: 'flat' } };

const plain: StampBrush = {
  profile: STAMP_BRUSH_UNMEASURED,
  name: 'Round', blend: 'normal', accumulation: { kind: 'glaze', build: 0 },
  tip: { image: { kit: 'wash', pack: 'vvds', file: 'tips/round.png' }, roundness: 1, sampling: 'isotropic' },
  spacing: 0.25, stepping: 'spread', dynamics: stampLinearDynamics({}), scatter: { count: 1, radius: 0, lateral: 0 },
  rotation: { angle: 0, randomStart: false }, flip: { x: false, y: false }, blur: { amount: 0, jitter: 0 },
  taper: { start: 0, end: 0, size: 1, opacity: 1, shape: 0, pressure: 0 }, falloff: 0, flow: 1,
};
// Measured as an import would: a hard round tip's support, from 8 to 16 px.
const support = { main: stampTipSupportOf(stampRoundTipFootprint()), dual: null };
const brush: StampBrush = {
  ...plain,
  profile: {
    kind: 'measured',
    key: { protocol: STAMP_BRUSH_PROFILE_PROTOCOL, settings: stampBrushProfileSettingsHash(plain), assets: '', medium: '' },
    provenance: { adapter: 'test', browser: 'test', renderer: 'test', seeds: ['a'], measuredAt: '2026-10-01T00:00:00Z' },
    samples: [{ diameter: 8, edge: stampBrushEvenEdge(4), edgeNoise: 0, support }, { diameter: 16, edge: stampBrushEvenEdge(8), edgeNoise: 0, support }],
  },
};

/** A group painted as one diagonal stroke from `from` to `to`. */
type GroupSketch = { id: string; from: StampPoint; to: StampPoint; options?: Omit<StampGroupOptions, 'composite'> };
const paintingOf = (groups: readonly GroupSketch[]) => compileStampPaintRecipe(stampPaintRecipe(FLAT, (paint) => {
  for (const { id, from, to, options } of groups) {
    const stroke = { brush, well: { paint: { kind: 'color', color: '#203040' } }, size: 10, path: [from, to] } as const;
    paint.group(id, { composite: 'opaque', ...options }, (group) => group.passage('p', {}, (pass) => pass.stroke('s', stroke)));
  }
}));
const square = (id: string, extra: Partial<GroupSketch> = {}): GroupSketch => ({ id, from: { x: 0, y: 0 }, to: { x: 400, y: 400 }, ...extra });

const built = (build: PaintMotionBuild): PaintMotion => {
  if (!build.ok) assert.fail(build.problems.join('\n'));
  return build.motion;
};
const problemsOf = (build: PaintMotionBuild) => (build.ok ? [] : build.problems);
const close = (a: StampPoint, b: StampPoint, what: string, within = 1e-6) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < within, `${what}: (${a.x}, ${a.y}) is not (${b.x}, ${b.y})`);

const body = { id: 'frog', clock: { hold: 2 }, pins: { chest: { at: { x: 200, y: 200 }, reach: 150 } } } satisfies PaintMotionNode<'chest'>;
const outline = { id: 'frog-ink', parent: 'frog', marks: { wobble: {} } } satisfies PaintMotionNode;
const puff: PaintPoseClip<'chest'> = {
  kind: 'poses', value: performance({ chest: { scale: 1 } }, [
    { at: 0, duration: 0.4, to: { chest: { scale: 1.3 } }, ease: motionCurves.quadratic.entrance },
    { at: 0.4, duration: 0.6, to: { chest: { scale: 1 } } },
  ], mixPaintNumbers),
};

test('a frame is the same in any order, render frames inside one hold share keys, and a key names one map', () => {
  const painting = paintingOf([square('frog'), square('frog-ink')]);
  const build = () => built(buildPaintMotion(painting, { nodes: [body, outline], bindings: [bindPaintNode(body, puff, { origin: 'puff' })], foldCheck: { from: 0, to: 3 } }));
  const probe = { x: 260, y: 180 };
  const read = (motion: PaintMotion, t: number) => [...paintMotionFrameAt(motion, paintMoment(t))].map(([id, s]) => `${id} ${s.warp?.key} ${JSON.stringify(s.warp?.map(probe))}`).join('\n');
  const times = Array.from({ length: 90 }, (_, i) => i / 30);
  const forwards = build(), forward = times.map((t) => read(forwards, t));
  // A fresh motion read in a fixed shuffle, every 37th frame round the ring, as a render in many tabs would.
  const shuffled = build();
  times.map((_, i) => (i * 37) % times.length).forEach((i) => assert.equal(read(shuffled, times[i]), forward[i]));
  // At 30 fps, 0.8 s and 0.81 s fall in one hold step (animation frames 19 and 19, held on twos to 18).
  assert.equal(read(forwards, 0.8), read(forwards, 0.81));
  const maps = new Map<string, string>();
  for (const line of forward.flatMap((frame) => frame.split('\n'))) {
    const [id, key, at] = line.split(' ');
    assert.equal(maps.get(`${id} ${key}`) ?? at, at, `key ${key} names one map`);
    maps.set(`${id} ${key}`, at);
  }
  const wobbled = paintMotionFrameAt(forwards, paintMoment(0.8)).get('frog-ink')!.warp!;
  assert.match(wobbled.key, /^wobble\("frog-ink",18,2\.2,45\)>pins\[radial/, 'the ink wobbles in its rest space, then bends with the body');
});

test('a point goes through its own bend and placement, then its parent\'s, as a rigger nests them', () => {
  // The parent bends paint only near (300, 0): a pin there moves it 20 px right. The child is placed 300 px right.
  const parent = { id: 'p', pins: { near: { at: { x: 300, y: 0 }, reach: 100 } } } satisfies PaintMotionNode<'near'>;
  const child = { id: 'c', parent: 'p' } satisfies PaintMotionNode;
  const painting = paintingOf([square('p'), square('c', { from: { x: 0, y: 0 }, to: { x: 40, y: 0 } })]);
  const motion = built(buildPaintMotion(painting, {
    nodes: [parent, child],
    bindings: [
      bindPaintNode(parent, { kind: 'poses', value: { near: { x: 20 } } }, { origin: 'nudge' }),
      bindPaintNode(child, { kind: 'place', value: { x: 300, y: 0 } }, { origin: 'carry' }),
    ],
  }));
  const state = paintMotionFrameAt(motion, paintMoment(0)).get('c')!;
  // Placed first, the child's (0, 0) lands at (300, 0), where the parent's bend takes it 20 px further.
  close(state.warp!.map({ x: 0, y: 0 }), { x: 320, y: 0 }, 'the child bends where it is placed');
  assert.equal(state.lay, undefined, 'its placement is inside the parent\'s bend, so it is in the warp');
});

test('placements outside every bend compose into one lay about the node\'s pivot', () => {
  const parent = { id: 'p', pivot: { x: 100, y: 0 }, pins: { all: { at: { x: 0, y: 0 }, reach: 1e6 } } } satisfies PaintMotionNode<'all'>;
  const child = { id: 'c', parent: 'p', pivot: { x: 0, y: 50 }, pins: { all: { at: { x: 0, y: 0 }, reach: 1e6 } } } satisfies PaintMotionNode<'all'>;
  const motion = built(buildPaintMotion(paintingOf([square('p'), square('c')]), {
    nodes: [parent, child],
    bindings: [
      bindPaintNode(child, { kind: 'poses', value: { all: { scale: 2 } } }, { origin: 'grow' }),
      bindPaintNode(child, { kind: 'place', value: { x: 0, y: 0, rotation: Math.PI / 2 } }, { origin: 'turn' }),
      bindPaintNode(parent, { kind: 'place', value: { x: 5, y: 0, scale: 3 } }, { origin: 'zoom' }),
    ],
  }));
  const state = paintMotionFrameAt(motion, paintMoment(0)).get('c')!;
  const rest = { x: 7, y: 3 };
  // The child's own scale ×2 about the origin is its warp; its turn and the parent's zoom, both rigid, its lay.
  const grown = { x: 14, y: 6 };
  close(state.warp!.map(rest), grown, 'the warp is the child\'s own bend');
  const laid = stampGroupSceneFromLayer(state.lay!.placement, grown, state.lay!.pivot);
  const twice = stampGroupSceneFromLayer({ x: 5, y: 0, rotation: 0, scale: 3 }, stampGroupSceneFromLayer({ x: 0, y: 0, rotation: Math.PI / 2, scale: 1 }, grown, child.pivot), parent.pivot);
  // A turn is rounded to a millionth of a radian, which moves paint 192 px out by 1e-4 px.
  close(laid, twice, 'the lay is the turn, then the zoom', 1e-3);
});

const beat = (direction: number) => ({ kind: 'flutter', at: { x: 0, y: 0 }, direction, least: 0.3, period: 0.5 }) as const;

test('two flutters with crossed axes give different keys for different maps, even at one spread', () => {
  const wings = { id: 'butterfly' } satisfies PaintMotionNode;
  const painting = paintingOf([square('butterfly')]);
  const at = (direction: number) => {
    const motion = built(buildPaintMotion(painting, {nodes:[wings], bindings:[bindPaintNode(wings, beat(direction), {origin:'wings'})]}));
    return paintMotionFrameAt(motion, paintMoment(.75)).get('butterfly')!.warp!;
  };
  const a = at(0), b = at(Math.PI / 2);
  const probe = { x: 20, y: 30 };
  assert.notDeepEqual(a.map(probe), b.map(probe), 'the maps differ');
  assert.notEqual(a.key, b.key, 'so their keys do');
});

test('a reseeding group takes its source token while a stuck group holds the first drawing', () => {
  const reseeded = { id: 'ink', marks: 'reseed' } satisfies PaintMotionNode;
  const still = { id: 'rock' } satisfies PaintMotionNode;
  const painting = paintingOf([square('ink', { options: { boil: drawingSchedule({ fps: 12 }) } }), square('rock', { options: { boil: drawingSchedule({ fps: 12 }) } })]);
  const motion = built(buildPaintMotion(painting, { nodes: [reseeded, still] }));
  assert.deepEqual(paintMotionFrameAt(motion, paintMoment(1.5)).get('ink')?.marks, { kind: 'written', token: 'initial/18' });
  assert.deepEqual(paintMotionFrameAt(motion, paintMoment(1.5)).get('rock')?.marks, { kind: 'written', token: 'initial/0' });
  const unboiled = buildPaintMotion(paintingOf([square('ink')]), { nodes: [reseeded] });
  assert.match(problemsOf(unboiled)[0], /^ink re-seeds its marks, but its group is compiled without a boil/);
});

test('a live child is posed by its own pins alone, and its parent\'s breath reaches it as its warp', () => {
  const chest = { id: 'body', pins: { chest: { at: { x: 200, y: 200 }, reach: 300 } } } satisfies PaintMotionNode<'chest'>;
  const sacAt = (scale: number) => paintingOf([{ id: 'sac', from: { x: 180, y: 260 }, to: { x: 180 + 40 * scale, y: 260 } }]).groups[0];
  const poses: string[] = [];
  const sac = {
    id: 'sac', parent: 'body', pins: { puff: { at: { x: 180, y: 260 }, reach: 80 } },
    marks: { live: (pose) => { poses.push(pose.key); return sacAt(pose.pins.puff?.scale ?? 1); } },
  } satisfies PaintMotionNode<'puff'>;
  const motion = built(buildPaintMotion(paintingOf([square('body'), { id: 'sac', from: { x: 180, y: 260 }, to: { x: 220, y: 260 } }]), {
    nodes: [chest, sac],
    bindings: [
      bindPaintNode(chest, { kind: 'breathe', pin: 'chest', amount: 0.05, period: 2 }, { origin: 'breath' }),
      bindPaintNode(sac, { kind: 'poses', value: performance({ puff: { scale: 1 } }, [{ at: 0, duration: 1, to: { puff: { scale: 1.9 } } }], mixPaintNumbers) }, { origin: 'puff' }),
    ],
  }));
  assert.equal(paintMotionFrameAt(motion, paintMoment(0)).get('sac'), undefined, 'at rest it draws as written');
  const puffed = paintMotionFrameAt(motion, paintMoment(1)).get('sac')!;
  assert.ok(puffed.marks?.kind === 'live', 'puffed, it is re-placed');
  assert.equal(puffed.marks.marks.passes[0].id, 'sac/p');
  const puffedKey = puffed.marks.key;
  assert.match(puffedKey, /^sac\{puff=0,0,0,1\.9\}$/);
  assert.match(puffed.warp!.key, /^pins\[radial\(200,200;300\)=0,0,0,1\.05\]$/, 'the breath, at its fullest, bends the sac too');
  paintMotionFrameAt(motion, paintMoment(3));
  assert.equal(poses.filter((key) => key === puffedKey).length, 1, 'each pose is compiled once');
});

test('the build names conflicts, missing pins and groups, a hold in seconds, a boil that folds and a pose that folds', () => {
  const painting = paintingOf([square('frog'), square('pond')]);
  const problems = problemsOf(buildPaintMotion(painting, {
    nodes: [body, { id: 'tadpole' }, { id: 'frog' }, { id: 'pond', clock: { hold: 2 }, marks: { wobble: { amount: 100, scale: 10 } } }],
    bindings: [
      bindPaintNode(body, puff, { origin: 'puff' }),
      bindPaintNode(body, { kind: 'breathe', pin: 'chest', amount: 0.02, period: 3 }, { origin: 'breath' }),
      // SAFETY: a pin the node lacks, as a scene written without the types would name it.
      bindPaintNode(body, { kind: 'breathe', pin: 'throat' as 'chest', amount: 0.1, period: 2 }, { origin: 'gulp' }),
    ],
  }));
  assert.deepEqual(problems, [
    'tadpole isn\'t a group of the painting',
    'frog is declared twice',
    'pond: its wobble of 100 px at 10 px can fold paint; keep the amount under 1.33 px at that scale',
    'gulp moves pins \'throat\', which frog doesn\'t have',
    'breath writes deform on frog\'s pin \'chest\', already bound by puff',
  ]);
  const shove: PaintPoseClip<'chest'> = { kind: 'poses', value: performance({ chest: { x: 0 } }, [{ at: 0, duration: 1, to: { chest: { x: 140 } } }], mixPaintNumbers) };
  const folds = problemsOf(buildPaintMotion(painting, { nodes: [body], bindings: [bindPaintNode(body, shove, { origin: 'shove' })], foldCheck: { from: 0, to: 1 } }));
  assert.equal(folds.length, 1);
  assert.match(folds[0], /^frog: at 0\.\d+s its warp folds near .*frog's pin 'chest' moves paint there most/);
});

test('a fold of π flips paint over its crease through the pivot, and the fold check lets it be', () => {
  const card = { id: 'card', pivot: { x: 200, y: 100 } } satisfies PaintMotionNode;
  const painting = paintingOf([square('card')]);
  const flip = performance(0, [{ at: 0, duration: 1, to: Math.PI, ease: motionCurves.quadratic.standard }]);
  const build = buildPaintMotion(painting, { nodes: [card], bindings: [bindPaintNode(card, { kind: 'fold', angle: flip }, { origin: 'flip' })], foldCheck: { from: 0, to: 1.5 } });
  const motion = built(build);
  const warp = paintMotionFrameAt(motion, paintMoment(1.2)).get('card')!.warp!;
  // A level crease through (200, 100): along it nothing moves; across it, y mirrors.
  close(warp.map({ x: 50, y: 100 }), { x: 50, y: 100 }, 'the crease stays');
  close(warp.map({ x: 50, y: 160 }), { x: 50, y: 40 }, 'below the crease goes above');
  const half = paintMotionFrameAt(motion, paintMoment(0.5)).get('card')!.warp!;
  close(half.map({ x: 50, y: 160 }), { x: 50, y: 100 }, 'halfway, edge-on: flat along its crease', 1e-3);
});

test('a strained and folded group\'s reach holds every frame\'s corners', () => {
  const card = { id: 'card', pivot: { x: 0, y: 400 } } satisfies PaintMotionNode;
  const painting = paintingOf([square('card')]);
  const land = performance({ x: 0, y: 0 }, [
    { at: 0, duration: 0.5, to: { x: 0.4, y: -0.2 } },
    { at: 0.5, duration: 0.5, to: { x: 0, y: 0 } },
  ], mixPaintNumbers);
  const tip = performance(0, [{ at: 0, duration: 1, to: 2.5 }]);
  const motion = built(buildPaintMotion(painting, {
    nodes: [card],
    bindings: [
      bindPaintNode(card, { kind: 'strain', value: land }, { origin: 'land' }),
      bindPaintNode(card, { kind: 'fold', angle: tip, crease: 0.3 }, { origin: 'tip' }),
      bindPaintNode(card, { kind: 'place', value: { x: 0, y: 0, scale: 1.5 } }, { origin: 'grow' }),
    ],
  }));
  const moments = Array.from({ length: 25 }, (_, f) => paintMoment(f / 24));
  const reach = paintGroupLaidReach(painting.groups[0], motion, moments);
  assert.equal(reach.kind, 'bounded');
  const box = reach.kind === 'bounded' ? reach.box! : assert.fail();
  for (const moment of moments) {
    const state = paintMotionFrameAt(motion, moment).get('card')!;
    for (const corner of [{ x: -5, y: -5 }, { x: 405, y: -5 }, { x: -5, y: 405 }, { x: 405, y: 405 }]) {
      const warped = state.warp ? state.warp.map(corner) : corner;
      const laid = state.lay ? stampGroupSceneFromLayer(state.lay.placement, warped, state.lay.pivot) : warped;
      assert.ok(laid.x >= box.x0 && laid.x <= box.x1 && laid.y >= box.y0 && laid.y <= box.y1, `at ${moment.at}s (${laid.x}, ${laid.y}) is outside the reach`);
    }
  }
});
