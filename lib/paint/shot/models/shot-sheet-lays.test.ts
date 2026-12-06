import assert from 'node:assert/strict';
import { test } from 'node:test';
import { motionCurves } from '#lib/picture/motion/models/motion.ts';
import { performance } from '#lib/platform/tuning/models/move.ts';
import { mixPaintNumbers, type PresentationValue } from '#lib/paint/animation/models/paint-value.ts';
import { STAMP_BRUSH_UNMEASURED, stampLinearDynamics, type StampBrush } from '#lib/paint/brush/models/stamp-brush.ts';
import { compilePaintingSelection, paintingStepNode } from '#lib/paint/document/models/painting-document-compile.ts';
import type { Layer, PaintingDocument } from '#lib/paint/document/models/painting-document.ts';
import { paintingPoseText, type PaintingPoses } from '#lib/paint/document/models/painting-pose.ts';
import { layersOf } from '#lib/paint/document/models/painting-selection.ts';
import { painting } from '#lib/paint/document/models/painting-source.ts';
import { PAPER_KEY_LIGHT } from '#lib/paint/painting/models/stamp-form.ts';
import { paintMoment, type PaintMoment } from '#lib/paint/painting/models/stamp-paint-frame-state.ts';
import { stampPointBox, stampStage } from '#lib/paint/painting/models/stamp-stage.ts';
import { stampRoundTipStatedProfile } from '#lib/paint/painting/models/stamp-tip-support.ts';
import { drawingSchedule } from '#lib/timing/drawings/models/drawing-schedule.ts';
import { dissolve, paintedSourceShares } from './shot-selection.ts';
import { compilePaintedShot } from './shot-compile.ts';
import { shotPlanePosesAt, shotPlaneSharesAt, shotRigGroupPivot, shotRigReader } from './shot-frame-plan.ts';
import type { PaintedShotProps, RigPart } from './shot-props.ts';
import { shotRigFound, type ShotRigCel, type ShotRigFound } from './shot-rigs.ts';
import { shotPlaneLayPlan, type ShotCardFilm } from './shot-sheet-lays.ts';

const FPS = 24;

const wash: StampBrush = {
  profile: STAMP_BRUSH_UNMEASURED, name: 'wash', blend: 'normal', media: 'wet', accumulation: { kind: 'glaze', build: 0 },
  tip: { image: { kit: 'watercolor', pack: 'vvds', file: 'tips/round.png' }, roundness: 1, sampling: 'isotropic' },
  spacing: 0.1, stepping: 'spread', dynamics: stampLinearDynamics({}), scatter: { count: 1, radius: 0, lateral: 0 },
  rotation: { angle: 0, randomStart: false }, flip: { x: false, y: false }, blur: { amount: 0, jitter: 0 },
  taper: { start: 0, end: 0, size: 1, opacity: 1, shape: 0, pressure: 0 }, falloff: 0, flow: 1,
};
wash.profile = stampRoundTipStatedProfile(wash);
const brushOf = () => wash;

const layer = (key: string): Layer => ({
  key, washes: [{
    key: `${key}-wash`,
    applications: [{
      kind: 'stroke', subpaths: [[{ x: 40, y: 100 }, { x: 200, y: 120 }]], brush: { kit: 'watercolor', brush: 'wash' }, diameterPx: 20,
      seed: key, charge: { kind: 'paint', mix: { parts: [{ pigment: '#3a4a6b', amount: 1 }], strength: 0.6 } },
    }],
  }],
});

/** A sky, and a heron of a body and a neck; `own`, the heron's group owns its sheet, so a rig draws it as pieces. */
const pond = (own: boolean) => painting({
  default: function pondDocument(): PaintingDocument {
    const heron = { key: 'heron', ...(own && { sheet: { kind: 'own', paper: { color: '#f4f2ed', absorbency: 0.5 } } as const }), children: [layer('body'), layer('neck')] };
    return { widthPx: 320, heightPx: 240, paper: { color: '#f4f2ed', absorbency: 0.5 }, medium: 'watercolour', layers: [layer('sky'), heron] };
  },
});

const camera: PaintedShotProps['camera'] = { stage: stampStage({ width: 320, height: 240 }, 2), fov: 35, lens: { bloom: 0, shutter: 'shut' }, animationFps: FPS };
/** The shots' span: every moment these tests plan, to 20 s. */
const SPAN: PaintedShotProps['span'] = { from: 0, to: 21, fps: FPS };
const HERON_PARTS: readonly RigPart[] = [
  { id: 'body', z: 0, parent: null, cels: ['body'] },
  { id: 'neck', z: 1, parent: 'body', joint: 'hinge', pivot: { x: 60, y: 100 }, cels: ['neck'] },
];

/** `props`' one plane planned at `at`, its marks solved at the same moment, every film painted over the strokes' box. */
function planAt(props: PaintedShotProps, at: PaintMoment) {
  const { shot, problems } = compilePaintedShot(props, []);
  assert.deepEqual(problems, []);
  const [plane] = shot!.planes;
  assert.ok(plane.kind === 'painted');
  const [{ selection }] = shotPlaneSharesAt(shot!, plane, at), compiled = compilePaintingSelection(selection.painting, brushOf, selection);
  const films = compiled.sheets.map(({ layers }) => layers.map((_, f) => ({ box: stampPointBox({ x: 30, y: 90, w: 180, h: 40 }), key: `film ${f}` })));
  // Rigs found with unit axes: what the plan reads of them is their parts' poses, not the paint they were found over.
  const found: ShotRigFound[] = [...shot!.rigs.values()].map((rig) => ({ rig, axes: new Map(rig.parts.map(({ id }) => [id, { direction: 0, length: 1 }])), skin: null }));
  const rigs = { found, read: shotRigReader(shot!.motion) }, solved = shotPlanePosesAt(plane, shot!.motion, rigs, at, false);
  return { compiled, solved, plan: shotPlaneLayPlan({ shot: shot!, plane, selection, compiled, films, solved, rigs, stage: camera.stage }, { at, shutter: null }) };
}

/** Rest cel `cel`, its pixels keyed `key`, opaque over its box. */
const restCel = (cel: string, key: string, x0: number, y0: number, w: number, h: number): ShotRigCel => ({ cel, key, picture: { x0, y0, w, h, rgba: new Float32Array(w * h * 4).fill(1) } });

const solvedText = (solved: PaintingPoses) => [...solved].map(([key, pose]) => `${key}=${paintingPoseText(pose)}`).join(';');

test("a boil's wobble moves finished paint: marks solve alike across epochs, while the lay and its picture's key move", () => {
  const props: PaintedShotProps = {
    camera, span: SPAN, planes: [{ id: 'front', depth: 1, source: layersOf(pond(false), ['sky', 'heron']), occurrences: { heron: { clock: { hold: 1 }, marks: { wobble: {} } } } }],
  };
  const [first, again, next] = [1.5, 1.5, 2.5].map((frame) => planAt(props, paintMoment(frame / FPS)));
  assert.equal(solvedText(next.solved), solvedText(first.solved));
  assert.equal(again.plan.key, first.plan.key);
  assert.notEqual(next.plan.key, first.plan.key);
});

test('an open shutter moves wobbling ink while its drawing holds', () => {
  const scene = pond(false), source = layersOf(scene, ['sky', 'heron'], { redraw: new Map([['heron', 'cel']]) });
  const props: PaintedShotProps = { camera, span: SPAN, planes: [{ id: 'front', depth: 1, source, occurrences: { heron: { marks: { wobble: {} } } } }] };
  const frame = 1 / FPS, start = planAt(props, paintMoment(frame)), end = planAt(props, paintMoment(frame + 0.01, frame));
  assert.equal(start.compiled, end.compiled);
  assert.notEqual(start.plan.key, end.plan.key);
});

test('source tokens survive a dissolve and select drawings independently on a shared sheet', () => {
  const scene = pond(false), drawings = drawingSchedule({ fps: 12 }, [{ at: 0.05, cadence: 'held' }]);
  const select = (t: number) => layersOf(scene, ['heron'], { redraw: new Map([['heron', drawings.at(t).token], ['neck', 'guide']]) });
  const read = (t: number) => {
    const selection = select(t);
    return compilePaintingSelection(scene, brushOf, selection).sheets[0].program.entries.map(({ deposit }) => deposit);
  };
  const [first, next] = [0, 0.05].map(read);
  assert.deepEqual(read(0.04), first);
  assert.deepEqual(read(1), next);
  assert.notDeepEqual(first[0], next[0]);
  assert.deepEqual(first[1], next[1]);
  assert.equal(paintedSourceShares(dissolve(select(0), select(0.04), 0.5)).length, 1);
  assert.deepEqual(paintedSourceShares(dissolve(select(0), select(0.05), 0.5)).map(({ weight }) => weight), [0.5, 0.5]);
});

test("the shot's light is in its planes' lay key, PAPER_KEY_LIGHT when it names none: another light re-lays a still plane", () => {
  const props: PaintedShotProps = { camera, span: SPAN, planes: [{ id: 'front', depth: 1, source: layersOf(pond(true), ['sky', 'heron']) }] };
  const at = paintMoment(1);
  const named = (light: PaintedShotProps['light']) => planAt({ ...props, light }, at).plan.key;
  assert.equal(planAt(props, at).plan.key, named(PAPER_KEY_LIGHT));
  assert.notEqual(named({ direction: 0, elevation: 0.5 }), named(PAPER_KEY_LIGHT));
});

test("a cel skinned to others solves under its skin's name: ends painted alike to the body, their necks apart, pose the body apart", () => {
  const parts: readonly RigPart[] = [
    { id: 'body', z: 0, parent: null, cels: ['body'] },
    { id: 'neck', z: 1, parent: 'body', joint: 'skin', pivot: { x: 60, y: 100 }, blend: 12, cels: ['neck'] },
  ];
  const { shot } = compilePaintedShot({
    camera, span: SPAN,
    planes: [{ id: 'front', depth: 1, source: layersOf(pond(false), ['sky', 'heron']), occurrences: { heron: { rig: { parts, pose: { neck: { rotation: 0.3 } } } } } }],
  }, []);
  const [plane] = shot!.planes, rig = shot!.rigs.get('front/heron')!, { motion } = shot!;
  assert.ok(plane.kind === 'painted');
  // An end's rig found over its own rest cels, its neck turned and nothing bent: the meshes part, the parts' maps don't.
  const bodyPose = (neck: ShotRigCel) => {
    const found = shotRigFound(rig, shotRigGroupPivot(rig, motion), [restCel('body', 'body', 30, 95, 60, 20), neck]);
    return paintingPoseText(shotPlanePosesAt(plane, motion, { found: [found], read: shotRigReader(motion) }, paintMoment(0), false).get('body')!);
  };
  const day = restCel('neck', 'day neck', 54, 60, 12, 45), dusk = restCel('neck', 'dusk neck', 50, 56, 18, 49);
  assert.notEqual(bodyPose(day), bodyPose(dusk));
  assert.equal(bodyPose(day), bodyPose(day));
});

test('a layer inside a rig drawn as pieces fades in its picture, its film and its share of the card alike; at 0 it lays nothing', () => {
  const piecesAt = (visibility: PresentationValue<number>) => {
    const { compiled, plan } = planAt({
      camera, span: SPAN,
      planes: [{ id: 'front', depth: 1, source: layersOf(pond(true), ['sky', 'heron']), occurrences: { heron: { rig: { parts: HERON_PARTS, pose: {} } }, neck: { visibility } } }],
    }, paintMoment(0));
    const [{ steps, levels }] = plan.pieces;
    return { laid: steps.map((index) => paintingStepNode(compiled, compiled.steps[index])), levels };
  };
  assert.deepEqual(piecesAt(1), { laid: ['heron', 'body', 'neck'], levels: null });
  // Laid in place: the heron's card, then its body and neck; the sky's sheet is the root's.
  assert.deepEqual(piecesAt(() => 0.5), { laid: ['heron', 'body', 'neck'], levels: { opacity: [1, 1, 0.5], counted: [[1], [1, 0.5]], fades: [] } });
  assert.deepEqual(piecesAt(0), { laid: ['heron', 'body'], levels: null });
});

/** A glow brightening from nothing to amount `to` over a second. */
const brightening = (to: number) => performance({ amount: 0, threshold: 0.3 }, [{ at: 0, duration: 1, to: { amount: to, threshold: 0.3 } }], mixPaintNumbers);

test("a glow in time is read at the held moment of the node stating it, shared by what it holds; at amount 0 nothing emits", () => {
  const props = (to: number): PaintedShotProps => ({
    camera, span: SPAN,
    planes: [{ id: 'front', depth: 1, source: layersOf(pond(false), ['sky', 'heron']), occurrences: { heron: { clock: { hold: 12 }, glow: brightening(to) }, neck: { glow: 'none' } } }],
  });
  const glowsAt = (at: number) => {
    const { plan } = planAt(props(1), paintMoment(at));
    return { emits: plan.emits, glows: plan.steps.map((step) => step?.glow ?? null) };
  };
  assert.deepEqual(glowsAt(0.4), { emits: false, glows: [null, null, null] });
  // Held on twelves: at 0.9 s the heron shows its half-second drawing, its glow halfway up.
  assert.deepEqual(glowsAt(0.9), { emits: true, glows: [null, { amount: 0.5, threshold: 0.3 }, null] });
  assert.deepEqual(compilePaintedShot(props(-1), []).problems.map(({ path, message }) => `${path}: ${message}`), [
    'front.occurrences.heron.glow: its glow needs an amount of 0 or more and a threshold in 0..1, not -0.5 and 0.3, at 0.5 s',
  ]);
});

/** A back laid a twentieth larger than the frame, drifting right 4 px a second: past its 8 px to spare after 2 s. */
const driftingBack = ({ at }: PaintMoment) => ({ placement: { x: 4 * at, y: 0, rotation: 0, scale: 1.05 }, pivot: { x: 160, y: 120 } });

test('the back laid by a callback is refused at the frame whose lay leaves the frame reading past its painting', () => {
  const props: PaintedShotProps = { camera, span: SPAN, planes: [{ id: 'back', depth: 1, lay: driftingBack, source: layersOf(pond(false), ['sky']) }] };
  planAt(props, paintMoment(1));
  assert.throws(() => planAt(props, paintMoment(3)), /^Error: shot: back\.lay: is the back, painted to 4 px inside the frame \(at 3 s\), and past its painting lies bare paper: at that moment, lay it 2\.4% larger about its pivot/);
});

const CARD_PAPER = { color: '#e9dfc8', absorbency: 0.5 } as const;

/**
 * A sky; a collage card holding a figure of two cels, `up` and `down`, and a `sitting` view of a `seat`; and a leaf
 * owning a sheet of its own.
 */
const collage = painting({
  default: function collageDocument(): PaintingDocument {
    const figure = { key: 'figure', children: [layer('up'), layer('down')] }, sitting = { key: 'sitting', children: [layer('seat')] };
    return {
      widthPx: 320, heightPx: 240, paper: { color: '#f4f2ed', absorbency: 0.5 }, medium: 'watercolour',
      layers: [layer('sky'), { key: 'collage', sheet: { kind: 'own', paper: CARD_PAPER }, children: [figure, sitting] }, { ...layer('leaf'), sheet: { kind: 'own', paper: CARD_PAPER } }],
    };
  },
});

const cardText = (films: readonly ShotCardFilm[]) => `card of ${films.map(({ film, shown }) => `${film} × ${shown}`).join(', ')}`;

test("a card is cut round what shows, a fading layer's share thinned; an own sheet's owner fades card and paint as one", () => {
  const props: PaintedShotProps = {
    camera, span: SPAN,
    planes: [{
      id: 'front', depth: 1, source: layersOf(collage, ['sky', 'collage', 'leaf']),
      occurrences: { figure: { rig: { parts: [{ id: 'figure', z: 0, parent: null, cels: ['up', 'down'] }], pose: {} } }, leaf: { visibility: 0.5 }, up: { visibility: 0.5 }, sitting: { visibility: 0 } },
    }],
  };
  const { plan } = planAt(props, paintMoment(0));
  const laid = plan.steps.map((step) => {
    if (!step) return null;
    if (step.lay.kind === 'film') return `${step.lay.layer} at ${step.opacity}`;
    return step.lay.kind === 'card' ? cardText(step.lay.films) : step.lay.kind;
  });
  // The hidden cel `down` and the view switched off cut no paper; `up` half shown counts half its coverage. Each card's
  // rim follows its last film, the leaf's inside its fade.
  assert.deepEqual(laid, ['sky at 1', 'card of 0 × 0.5', 'up at 0.5', null, 'seat at 1', 'rim', 'card of 0 × 1', 'leaf at 1', 'rim']);
  assert.deepEqual(plan.fades, [{ node: 'sitting', first: 4, last: 4, visibility: 0 }, { node: 'leaf', first: 6, last: 8, visibility: 0.5 }]);
});

/** The pond revealed: the heron's group by a field arriving left to right, its neck by a stroke of its own as well. */
const revealedPond = painting({
  default: function revealedPondDocument(): PaintingDocument {
    const neck: Layer = { ...layer('neck'), reveal: { kind: 'strokes', strokes: [{ points: [{ x: 40, y: 100 }, { x: 200, y: 120 }], widthPx: 40, from: 1, to: 3 }] } };
    const heron = { key: 'heron', reveal: { kind: 'field', base: { kind: 'linear', from: { x: 40, y: 0, value: 0 }, to: { x: 200, y: 0, value: 2 } } }, children: [layer('body'), neck] } as const;
    return { widthPx: 320, heightPx: 240, paper: { color: '#f4f2ed', absorbency: 0.5 }, medium: 'watercolour', layers: [layer('sky'), heron] };
  },
});

test("a reveal moves its picture's key, never what it solves, until it's over; a film is cut by its groups' reveals and its own", () => {
  const plannedAt = (at: number) => planAt({ camera, span: SPAN, planes: [{ id: 'front', depth: 1, source: layersOf(revealedPond, ['sky', 'heron'], { at }) }] }, paintMoment(at));
  const [early, late, over, longOver] = [1, 2, 10, 20].map(plannedAt);
  assert.equal(solvedText(late.solved), solvedText(early.solved));
  assert.notEqual(late.plan.key, early.plan.key);
  // Past every reveal's window it shows as it ever will: a later frame lays nothing anew.
  assert.equal(longOver.plan.key, over.plan.key);
  const [[sky, body, neck]] = early.plan.reveals;
  assert.deepEqual([sky, body, neck].map((links) => links.map(({ reveal }) => reveal.kind)), [[], ['field'], ['field', 'strokes']]);
});
test('a node placed at scale 0 lays nothing there, and its marks solve where they rest, mapped onto no point', () => {
  const shrinking = performance({ scale: 1 }, [
    { at: 0, duration: 1, to: { scale: 0 }, ease: motionCurves.dissolve },
    { at: 1, duration: 1, to: { scale: 1 }, ease: motionCurves.dissolve },
  ], mixPaintNumbers);
  // The shutter open, as a move this fast needs.
  const props: PaintedShotProps = {
    camera: { ...camera, lens: { bloom: 0, shutter: 1 / 48 } }, span: SPAN,
    planes: [{
      id: 'front', depth: 1, source: layersOf(pond(false), ['sky', 'heron']),
      occurrences: { heron: { pivot: { x: 120, y: 110 }, bindings: [{ clip: { kind: 'place', value: shrinking }, origin: 'shrink' }] } },
    }],
  };
  const opacities = (at: number) => planAt(props, paintMoment(at)).plan.steps.map((step) => step && step.lay.kind === 'film' && `${step.lay.layer} at ${step.opacity}`);
  assert.deepEqual(opacities(0.5), ['sky at 1', 'body at 1', 'neck at 1']);
  assert.deepEqual(opacities(1), ['sky at 1', 'body at 0', 'neck at 0']);
  assert.equal(solvedText(planAt(props, paintMoment(1)).solved), solvedText(planAt(props, paintMoment(0)).solved));
});

test('a leaf folding over lays its card shaded by the light, then turned away its card alone, and edge-on nothing', () => {
  // Through edge-on within a frame, so no sliver lingers: exactly π/2 at 0.5 s.
  const turn = performance(0, [
    { at: 0, duration: 11 / 24, to: 1.3 },
    { at: 11 / 24, duration: 0.5 - 11 / 24, to: Math.PI / 2 },
    { at: 0.5, duration: 13 / 24 - 0.5, to: 1.85 },
    { at: 13 / 24, duration: 1 - 13 / 24, to: Math.PI },
  ]);
  const props: PaintedShotProps = {
    camera, span: SPAN,
    planes: [{ id: 'front', depth: 1, source: layersOf(collage, ['sky', 'leaf']), occurrences: { leaf: { bindings: [{ clip: { kind: 'fold', angle: turn }, origin: 'turn' }] } } }],
  };
  const laidAt = (t: number) => planAt(props, paintMoment(t)).plan.steps.map((step) => step && (step.lay.kind === 'pieces' || step.lay.kind === 'rim' ? step.lay.kind : `${step.lay.kind} ${step.lay.shade.toFixed(3)}`));
  assert.deepEqual(laidAt(0), ['film 1.000', 'card 1.000', 'film 1.000', 'rim']);
  // Tipped back below its level crease, toward the light's 50° up from screen-left, it darkens a little; past π/2 it's
  // paper. Its rim step stays: the relief lays a rim only where its card was cast.
  const [, tipped] = laidAt(0.25);
  assert.ok(tipped && Number(tipped.split(' ')[1]) < 1, tipped ?? '');
  assert.deepEqual(laidAt(0.5).slice(1), [null, null, 'rim']);
  assert.deepEqual(laidAt(0.75).slice(1).map((each) => each?.split(' ')[0] ?? null), ['card', null, 'rim']);
});

/** A sky, and a book: an own sheet holding a cover and two cards standing on it, a tab and a flag, each its own sheet. */
const book = painting({
  default: function bookDocument(): PaintingDocument {
    const card = (key: string) => ({ key, sheet: { kind: 'own', paper: CARD_PAPER } as const, children: [layer(`${key}-face`)] });
    return {
      widthPx: 320, heightPx: 240, paper: { color: '#f4f2ed', absorbency: 0.5 }, medium: 'watercolour',
      layers: [layer('sky'), { key: 'book', sheet: { kind: 'own', paper: CARD_PAPER }, children: [layer('cover'), card('tab'), card('flag')] }],
    };
  },
});

test('a card turned over lays the cards standing on it first, each whole and last one first, under its blank back', () => {
  const props = (angle: number): PaintedShotProps => ({
    camera, span: SPAN,
    planes: [{
      id: 'front', depth: 1, source: layersOf(book, ['sky', 'book']),
      occurrences: { book: { bindings: [{ clip: { kind: 'fold', angle }, origin: 'turn' }] }, flag: { visibility: 0.5 } },
    }],
  });
  const laidAt = (angle: number) => {
    const { compiled, plan } = planAt(props(angle), paintMoment(0));
    const steps = plan.order.map((index, place) => {
      const step = compiled.steps[index];
      return `${step.kind} ${paintingStepNode(compiled, step)}${plan.steps[place] ? '' : ' (nothing)'}`;
    });
    return { steps, fades: plan.fades.map(({ node, first, last }) => `${node} ${first}..${last}`), key: plan.key };
  };
  const open = laidAt(0.4), shut = laidAt(2.4);
  assert.deepEqual(open.steps, [
    'film sky', 'card book', 'film cover', 'rim book', 'card tab', 'film tab-face', 'rim tab', 'card flag', 'film flag-face', 'rim flag',
  ]);
  // Turned past upright, its paint and its cards' faces turn away; the flag's fade follows its run.
  assert.deepEqual(shut.steps, [
    'film sky', 'card flag', 'film flag-face (nothing)', 'rim flag', 'card tab', 'film tab-face (nothing)', 'rim tab', 'card book', 'film cover (nothing)', 'rim book',
  ]);
  assert.deepEqual([open.fades, shut.fades], [['flag 7..9'], ['flag 1..3']]);
  assert.notEqual(shut.key, open.key);
});
