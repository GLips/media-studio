import { motionCurves, perceptualSpring } from '#lib/picture/motion/models/motion.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { performance } from '#lib/platform/tuning/models/move.ts';
import type { PaintShotCamera } from '#lib/paint/animation/models/paint-camera-build.ts';
import { bindPaintCamera, type PaintCameraMovePose, type PaintCameraShutter } from '#lib/paint/animation/models/paint-camera.ts';

import { mixPaintNumbers, type PresentationValue } from '#lib/paint/animation/models/paint-value.ts';
import type { Layer, PaintingDocument } from '#lib/paint/document/models/painting-document.ts';
import { layersOf } from '#lib/paint/document/models/painting-selection.ts';
import { painting } from '#lib/paint/document/models/painting-source.ts';
import { stampStage } from '#lib/paint/painting/models/stamp-stage.ts';
import { compilePaintedShot } from './shot-compile.ts';
import type { PaintedShotProps, PlaneProps } from './shot-props.ts';

const spring = perceptualSpring(0.3);

const layer = (key: string): Layer => ({
  key, washes: [{
    key: `${key}-wash`,
    applications: [{
      kind: 'stroke', subpaths: [[{ x: 40, y: 100 }, { x: 200, y: 120 }]], brush: { kit: 'watercolor', brush: 'wash' }, diameterPx: 20,
      seed: key, charge: { kind: 'paint', mix: { parts: [{ pigment: '#3a4a6b', amount: 1 }], strength: 0.6 } },
    }],
  }],
});

const pond = painting({
  default: function pond(): PaintingDocument {
    return { widthPx: 320, heightPx: 240, paper: { color: '#f4f2ed', absorbency: 0.5 }, medium: 'watercolour', layers: [layer('sky'), layer('swift'), layer('swallow'), layer('swallow-up')] };
  },
});

/** Two seconds' warnings, `<severity> <owner>: <message>`, of a back at depth 4 and birds at depth 1 doing as `birds` says, under `camera`. */
function warningsOf(camera: Pick<PaintShotCamera, 'lens' | 'bindings'>, birds: PlaneProps['occurrences'] = {}): string[] {
  const { problems } = compilePaintedShot({
    camera: { stage: stampStage({ width: 320, height: 240 }, 2), fov: 35, ...camera },
    span: { from: 0, to: 2, fps: 24 },
    planes: [
      { id: 'back', depth: 4, source: layersOf(pond, ['sky']) },
      { id: 'birds', depth: 1, source: layersOf(pond, ['swift', 'swallow', 'swallow-up']), occurrences: birds },
    ],
  } satisfies PaintedShotProps, []);
  return problems.map(({ severity, owner, message }) => `${severity} ${owner}: ${message}`);
}

/**
 * A swift flying 120 px in a second and stopping by `arrival`, held on `hold`s (unheld when left out), a swallow
 * appearing at 1.5 s and swapped for its wings-up view at 1.75 s, under a shutter `shutter` open.
 */
const flight = (arrival: (share: number) => number, shutter: PaintCameraShutter, hold?: number) => warningsOf({ lens: { bloom: 0, shutter } }, {
  swift: { ...(hold && { clock: {hold} }), bindings: [{ clip: { kind: 'place', value: performance({ x: 0 }, [{ at: 0, duration: 1, to: { x: 120 }, ease: arrival }], mixPaintNumbers) }, origin: 'flight' }] },
  swallow: { visibility: ({ at }) => (at >= 1.5 && at < 1.75 ? 1 : 0) },
  'swallow-up': { visibility: ({ at }) => (at < 1.75 ? 0 : 1) },
});

test('a shot warns, naming drawable, time and pace, of a stop at full speed, a move the shut shutter strobes, and a pop, not a swap', () => {
  const warned = flight(motionCurves.linear, 'shut');
  assert.equal(warned.length, 3, warned.join('\n'));
  assert.match(warned[0], /^warning birds\/swift: its speed jumps at 1 s, from 5 to 0 px a frame: ease the move into its landing$/);
  assert.match(warned[1], /^warning birds\/swift: moves up to 5 px a frame with the shutter shut, from 0 s to 1 s; past 1\.9 px a frame it strobes/);
  assert.match(warned[2], /^warning birds\/swallow: its visibility steps from 0 to 1 within a frame at 1\.5 s: it pops in or out; fade it over a few frames$/);
  // The same stop eased into under an open shutter warns only of the pop.
  assert.deepEqual(flight(motionCurves.quadratic.standard, 1 / 48).map((each) => each.split(':')[0]), ['warning birds/swallow']);
});

test("a hold's steps strobe through an open shutter, and the warning says to hold on ones", () => {
  const swift = flight(motionCurves.quadratic.standard, 1 / 48, 2).filter((each) => each.startsWith('warning birds/swift'));
  // One warning for the held stretch, though its steps fall every other frame.
  assert.equal(swift.length, 1, swift.join('\n'));
  assert.match(swift[0], /^warning birds\/swift: steps up to [\d.]+ px at a time as its hold steps, from [\d.]+ s to [\d.]+ s; a held drawing holds through the shutter, so a step past 1\.9 px strobes: hold it on ones, or slow it$/);
});

test('a dolly that reverses at speed reports one hard arrival on the camera', () => {
  const knock = performance<PaintCameraMovePose>({ dolly: 0 }, [
    { at: 0.5, duration: 0.5, to: { dolly: 0.2 }, ease: motionCurves.quadratic.exit },
    { at: 1, duration: 0.5, to: { dolly: 0 }, ease: motionCurves.quadratic.entrance },
  ], mixPaintNumbers);
  const warned = warningsOf({ lens: { bloom: 0, shutter: 1 / 48 }, bindings: [bindPaintCamera({ kind: 'move', value: knock }, { origin: 'knock' })] });
  assert.equal(warned.length, 1, warned.join('\n'));
  assert.match(warned[0], /^warning camera: its speed jumps at 1 s \(knock\), from [\d.]+ to [\d.]+ px a frame at depth 1: ease the move/);
});

/** The edge-on warnings of the swift folding over its crease as `angle` says, over two seconds. */
const foldWarnings = (angle: PresentationValue<number>) =>
  warningsOf({ lens: { bloom: 0, shutter: 1 / 48 } }, { swift: { bindings: [{ clip: { kind: 'fold', angle }, origin: 'turn' }] } }).filter((each) => each.includes('edge-on'));

test('a card lingering edge-on warns, naming when; a flip snapping through it in a frame does not', () => {
  const lingering = foldWarnings(performance(0, [
    { at: 0, duration: 0.5, to: 1.5 },
    { at: 0.5, duration: 0.5, to: 1.6 },
    { at: 1, duration: 0.5, to: 0 },
  ]));
  assert.equal(lingering.length, 1, lingering.join('\n'));
  assert.match(lingering[0], /^warning birds\/swift: birds\/swift is folded within about 10° of edge-on from 0\.\d+ s to 1\.\d+ s; it reads as a sliver/);
  assert.deepEqual(foldWarnings(performance(0, [{ at: 1 - spring.arrival, duration: spring.settled, to: Math.PI, ease: share => spring(share * spring.settled) }])), []);
});
