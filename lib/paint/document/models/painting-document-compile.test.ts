import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stampSheetEntryKey, stampSheetHeadKey } from '#lib/paint/painting/models/stamp-sheet-state-key.ts';
import { stampSheetSolvePlan, stampSheetWrapHalo } from '#lib/paint/painting/models/stamp-sheet-wrap.ts';
import type { StampSheetCompositeStep } from '#lib/paint/painting/models/stamp-sheet-program.ts';
import type { StampWrap } from '#lib/paint/painting/models/stamp-stage.ts';
import { paintingCanvasPrefix } from './painting-canvas-prefix.ts';
import { compilePaintingSelection } from './painting-document-compile.ts';
import type { Layer, PaintingDocument, SheetCard } from './painting-document.ts';
import { painting, type PaintingEvaluation } from './painting-source.ts';
import { paintingTestBrushOf, paintingTestBrushSpanning } from './painting-test-brush.ts';
import * as meadow from './meadow.painting.ts';
import { foldTurnInPlane } from '#lib/picture/motion/models/fold.ts';
import { paintingPoseMap, paintingSheetPosed, paintingSimilarityPose, type PaintingNodePose } from './painting-pose.ts';
import { stampMarksList, type PlacedStamp } from '#lib/paint/brush/models/stamp-mark-rows.ts';
import { STAMP_FIGURE_CARD_FADE_PX } from '#lib/paint/painting/models/stamp-card-edge.ts';

const brushOf = paintingTestBrushOf;
/** `evaluation`'s root sheet as its program, every layer selected. */
const rootProgram = (evaluation: PaintingEvaluation) => compilePaintingSelection(evaluation, brushOf).sheets[0].program;

test('the meadow compiles to its sheet order: a film per layer, a wash per wash, its treeline waiting on wet paper', () => {
  const program = rootProgram(painting(meadow));
  assert.deepEqual(program.films.map(({ name }) => name), ['landscape', 'cloud']);
  assert.deepEqual(program.washes.map(({ name, film }) => [name, film]), [['sky', 0], ['hill', 0], ['cloud-wash', 1]]);
  assert.deepEqual(program.entries.map(({ name, wash: w, on }) => [name, w, on]), [['sky-flood', 0, null], ['treeline', 0, 'wet'], ['hill-flood', 1, null], ['cloud-wash.applications[0]', 2, null]]);
  const [sky, treeline, , cloud] = program.entries;
  assert.equal(sky.deposit.kind, 'flood');
  assert.equal(treeline.deposit.within?.length, 1);
  assert.ok(cloud.deposit.kind === 'flood' && cloud.deposit.flood.barrier.edge?.soft === 14);
  // A property step re-reads only what it changes: the hill's entry, not the sky's.
  const higher = rootProgram(painting(meadow, { hillTopPx: 210 }));
  assert.deepEqual(higher.entries.map(({ digest }, k) => digest === program.entries[k].digest), [true, true, false, true]);
});

const square = (x0: number, size: number) => [{ x: x0, y: x0 }, { x: x0 + size, y: x0 }, { x: x0 + size, y: x0 + size }, { x: x0, y: x0 + size }];
const ringedDocument = (rings: readonly ReturnType<typeof square>[], diameterPx = 24): PaintingDocument => ({
  widthPx: 300, heightPx: 300, paper: { color: '#ffffff', absorbency: 0.5 }, medium: 'watercolour',
  layers: [{ key: 'target', washes: [{ key: 'rings', applications: [{
    kind: 'fill', area: { region: { kind: 'polygon', rings } },
    brush: { style: 'watercolor', brush: 'wash' }, diameterPx, seed: 'rings', charge: { kind: 'paint', mix: { parts: [{ pigment: '#335577', amount: 1 }], strength: 0.6 } },
  }] }] }],
});

test("a selection refuses a fill its brush isn't measured across before planning, naming the fill and its field", () => {
  const spanning = paintingTestBrushSpanning(8, 512), fine = painting({ default: () => ringedDocument([square(20, 260)], 4) });
  assert.throws(
    () => compilePaintingSelection(fine, () => spanning),
    /rings\.applications\[0\]\.diameterPx: a fill plans its strokes by its brush's measured profile, and watercolor's wash is measured from 8 to 512 px, not at 4/,
  );
});

test('a fill with an island in its hole floods both outer rings as one deposit, stopped at the ringed area', () => {
  const compiled = (rings: readonly ReturnType<typeof square>[]) => rootProgram(painting({ default: () => ringedDocument(rings) })).entries[0].deposit;
  const ringed = compiled([square(20, 260), square(80, 140), square(130, 40)]), outline = compiled([square(20, 260)]);
  assert.ok(ringed.kind === 'flood');
  assert.equal(ringed.flood.barrier.rings?.length, 3);
  assert.ok(ringed.stamps.length > outline.stamps.length, 'the island is flooded besides the outline');
});

const strokedDocument = (profile: (along: number) => number, from = { x: 20, y: 60 }, to = { x: 180, y: 60 }): PaintingDocument => ({
  widthPx: 200, heightPx: 120, paper: { color: '#ffffff', absorbency: 0.5 }, medium: 'watercolour',
  layers: [{ key: 'ink', washes: [{ key: 'line', applications: [{
    kind: 'stroke', subpaths: [[from, to]], hand: { profile },
    brush: { style: 'watercolor', brush: 'wash' }, diameterPx: 16, seed: 'line', charge: { kind: 'paint', mix: { parts: [{ pigment: '#223344', amount: 1 }], strength: 0.8 } },
  }] }] }],
});

test('a canvas prefix lends its compiled dry film to delivery under a group, but a new medium recompiles it', () => {
  const doc = strokedDocument(() => 1);
  const ink: Layer = { key: 'ink', washes: [{ key: 'line', wetHistory: false, applications: [{
    kind: 'stroke', subpaths: [[{ x: 20, y: 60 }, { x: 180, y: 60 }]], brush: { style: 'watercolor', brush: 'wash' },
    diameterPx: 16, seed: 'line', charge: { kind: 'paint', mix: { parts: [{ pigment: '#223344', amount: 1 }], strength: 0.8 } },
  }] }] };
  const prefix = paintingCanvasPrefix(painting({ default: () => ({ ...doc, layers: [ink] }) }), brushOf, { x0: 0, y0: 0, cell: 1, rows: 1, columns: 1 });
  const delivered = (medium: PaintingDocument['medium']) => rootProgram(painting({ default: () => ({
    ...doc, medium, layers: [{ key: 'actor', children: [ink] }],
  }) })).entries[0];
  const before = prefix.programs[0].entries[0], after = delivered(doc.medium);
  assert.equal(after.deposit, before.deposit);
  assert.equal(after.digest, before.digest);
  assert.notDeepEqual(after.chain, before.chain);
  assert.notEqual(delivered('gouache').deposit, before.deposit);
});

/** A painting point in the stamp's bristle frame, in brush diameters. */
function strokeCoordinates(stamp: PlacedStamp, point: { x: number; y: number }) {
  const [along, across, seed, diameter] = stamp.ribbon!;
  const nx = Math.cos(stamp.acrossTurn), ny = Math.sin(stamp.acrossTurn);
  const dx = point.x - stamp.x, dy = point.y - stamp.y;
  return [along + (dx * ny - dy * nx) / diameter, across + (dx * nx + dy * ny) / stamp.diameter, seed];
}

test('overlapping bristle stamps keep signed stroke coordinates under a scaled turn and a scaled mirror', () => {
  const document = painting({ default: () => strokedDocument(() => 1) });
  const program = compilePaintingSelection(document, ref => ({
    ...brushOf(ref), colorVariation: { bristles: 8, strength: 0.1, ridge: 0.05 }, scatter: { count: 2, radius: 0.15, lateral: 0.2 },
  })).sheets[0].program;
  const poses: PaintingNodePose[] = [
    paintingSimilarityPose({ ma: 0, mb: 1.75, kx: 180, ky: 0 }),
    { kind: 'warp', text: 'scaled mirror', map: ({ x, y }) => ({ x: 1.5 * x + 8, y: 190 - 1.5 * y }), turn: foldTurnInPlane(0) },
  ];
  const rest = stampMarksList(program.entries[0].deposit.stamps);
  for (const pose of poses) {
    const moved = paintingSheetPosed(document.tree, program, new Map([['ink', pose]]));
    const stamps = stampMarksList(moved.entries[0].deposit.stamps);
    for (const y of [58, 62]) {
      const point = { x: 24, y }, expected = strokeCoordinates(rest[0], point);
      assert.ok(expected[1] * strokeCoordinates(rest[0], { x: 24, y: 120 - y })[1] < 0);
      for (const stamp of stamps.slice(0, 5)) {
        const coords = strokeCoordinates(stamp, paintingPoseMap(pose)(point));
        coords.forEach((value, k) => assert.ok(value > expected[k] - 1e-5 && value < expected[k] + 1e-5, `${coords.join(', ')} versus ${expected.join(', ')}`));
      }
    }
  }
});

test("a stroke's hand curve enters its key through the stamps it lays: two curves, two keys; the same curve, one", () => {
  const keyOf = (profile: (along: number) => number) => {
    const program = rootProgram(painting({ default: () => strokedDocument(profile) }));
    return stampSheetEntryKey(stampSheetHeadKey(program.head), program.entries[0]);
  };
  const [rising, falling, risingAgain] = [keyOf((along) => 0.2 + 0.8 * along), keyOf((along) => 1 - 0.8 * along), keyOf((along) => 0.2 + 0.8 * along)];
  assert.notEqual(rising, falling);
  assert.equal(rising, risingAgain);
});

/** A layer laying one dab. */
const dab = (key: string): Layer => ({
  key, washes: [{ key: `${key}-wash`, applications: [{
    kind: 'stamps', placements: [{ x: 50, y: 50 }], brush: { style: 'watercolor', brush: 'wash' }, diameterPx: 20, seed: key,
    charge: { kind: 'paint', mix: { parts: [{ pigment: '#335577', amount: 1 }], strength: 0.6 } },
  }] }],
});
const OWN = { kind: 'own', paper: { color: '#efe6d2', absorbency: 0.4 } } as const;

const stepText = (step: StampSheetCompositeStep) => (step.kind === 'film' ? `${step.sheet}/${step.film}` : `${step.kind} ${step.sheet}`);

test("a selection's sheets: an own sheet's card before all under its owner, a nested one inside its parent's run, its rim after its last film, a scene layer in the root's program", () => {
  const heron = painting({
    default: (): PaintingDocument => ({
      widthPx: 100, heightPx: 100, paper: { color: '#ffffff', absorbency: 0.5 }, medium: 'watercolour',
      layers: [dab('water'), { key: 'heron', children: [dab('body'), {
        key: 'wing', sheet: OWN, children: [{ key: 'tip', sheet: OWN, children: [dab('feather')] }, dab('vane'), { ...dab('shadow'), sheet: { kind: 'scene' } }],
      }] }],
    }),
  });
  const all = compilePaintingSelection(heron, brushOf);
  assert.deepEqual(all.sheets.map(({ sheet, program }) => [sheet.owner, program.films.map(({ name }) => name)]), [[null, ['water', 'body', 'shadow']], ['wing', ['vane']], ['tip', ['feather']]]);
  // The wing's vane is laid over the tip's card, so the wing's rim waits for it: a rim at the card would be painted over.
  assert.deepEqual(all.steps.map(stepText), ['0/0', '0/1', 'card 1', 'card 2', '2/0', 'rim 2', '1/0', 'rim 1', '0/2']);
  // The root's sheet is always there, its paper the ground; a selection paints its own layers as a painting of their own.
  const wing = compilePaintingSelection(heron, brushOf, { layers: ['wing'] });
  assert.deepEqual(wing.sheets.map(({ sheet, layers }) => [sheet.owner, layers]), [[null, [4]], ['wing', [3]], ['tip', [2]]]);
  assert.deepEqual(wing.sheets[0].program.entries.map(({ chain }) => chain), [[1, 3, 7]]);
});

test("a flat own sheet lays its card and no rim; one turning only its shadow off keeps its rim; a figure card lies flat, cut round its figure", () => {
  const document = (card: SheetCard): PaintingDocument => ({
    widthPx: 100, heightPx: 100, paper: { color: '#ffffff', absorbency: 0.5 }, medium: 'watercolour',
    layers: [{ key: 'leaf', sheet: { ...OWN, card }, children: [dab('blade')] }],
  });
  const steps = (card: SheetCard) => compilePaintingSelection(painting({ default: () => document(card) }), brushOf).steps.map(stepText);
  assert.deepEqual(steps('flat'), ['card 1', '1/0']);
  assert.deepEqual(steps({ shadow: false }), ['card 1', '1/0', 'rim 1']);
  const figure = { kind: 'polygon', rings: [[{ x: 10, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 60 }]] } as const;
  assert.deepEqual(steps({ figure }), ['card 1', '1/0']);
  const { program } = compilePaintingSelection(painting({ default: () => document({ figure }) }), brushOf).sheets[1];
  assert.deepEqual(program.edge, { kind: 'figure', rings: figure.rings, fadePx: STAMP_FIGURE_CARD_FADE_PX });
});

test("a redraw token reseeds its layer's marks and keys alone: each token lays them anew, the same token alike", () => {
  const evaluation = painting(meadow);
  const rootOf = (redraw?: ReadonlyMap<string, string>) => compilePaintingSelection(evaluation, brushOf, { redraw }).sheets[0].program;
  const still = rootOf(), boiled = rootOf(new Map([['landscape', 'cel:a']])), again = rootOf(new Map([['landscape', 'cel:a']]));
  assert.deepEqual(boiled.entries.map(({ digest }, k) => digest === still.entries[k].digest), [false, false, false, true]);
  assert.notEqual(boiled.entries[0].deposit.id, still.entries[0].deposit.id);
  assert.deepEqual(again.entries.map(({ digest }) => digest), boiled.entries.map(({ digest }) => digest));
});

test("a layer left out leaves another's deposits as they were: a deposit is named, and seeded, by keys, not places", () => {
  const cloudOf = (layers?: readonly string[]) => compilePaintingSelection(painting(meadow), brushOf, { layers }).sheets[0].program.entries.at(-1)!.deposit;
  assert.deepEqual(cloudOf(['cloud']), cloudOf());
});

test('a wrapped document is keyed apart from itself unwrapped and wrapped otherwise, and an unwrapped head reads no wrap', () => {
  const head = (wrap?: StampWrap) => rootProgram(painting({ default: () => ({ ...strokedDocument(() => 1), ...(wrap && { wrap }) }) })).head;
  const heads = [head(), head('x'), head('y'), head('xy')];
  assert.equal(new Set(heads).size, heads.length);
  assert.ok(!heads[0].includes('wrap'));
});

/** Whether `d` px is a whole number of `period`s, to a stored mark's float32 rounding. */
const wholePeriods = (d: number, period: number) => Math.abs(d / period - Math.round(d / period)) < 1e-6;

test("banded for its solve, a stroke run past a tile's corner lays its copies a period back on each axis and across the corner, each reading as its stamp", () => {
  // Across both seams of a 200 × 120 tile, by its corner: from (150, 90) to (260, 150).
  const program = rootProgram(painting({ default: () => ({ ...strokedDocument(() => 1, { x: 150, y: 90 }, { x: 260, y: 150 }), wrap: 'xy' }) }));
  assert.equal(program.wrap, 'xy');
  const halo = stampSheetWrapHalo(program), plan = stampSheetSolvePlan(program);
  // A power of two, so a pose or edit widening the widest reach a little keeps the sheet's key.
  assert.ok(Number.isInteger(Math.log2(halo)) && halo >= 8 * Math.SQRT2 + 2, `a halo of ${halo} px reaches a 16 px stamp's turned corner and its edge`);
  assert.deepEqual([plan.stage.margin, plan.stage.wrapPeriods], [halo, { x: 200, y: 120 }]);
  const planned = program.entries[0].deposit, banded = plan.painted().entries[0].deposit;
  // Each stamp, then its copies, each keeping where it was placed: whole periods away, within the halo's reach.
  const originals = stampMarksList(banded.stamps).filter(({ x, y, rest }) => rest.x === x && rest.y === y);
  assert.deepEqual(originals.map(({ x, y }) => [x, y]), stampMarksList(planned.stamps).map(({ x, y }) => [x, y]));
  const copies = stampMarksList(banded.stamps).filter(({ x, y, rest }) => rest.x !== x || rest.y !== y);
  assert.ok(copies.every(({ x, y, rest }) => wholePeriods(x - rest.x, 200) && wholePeriods(y - rest.y, 120) && x > -2 * halo && x < 200 + 2 * halo && y > -2 * halo && y < 120 + 2 * halo));
  const shifted = (dx: number, dy: number) => copies.some(({ x, y, rest }) => Math.abs(x - rest.x - dx) < 1e-4 && Math.abs(y - rest.y - dy) < 1e-4 && x >= 0 && y >= 0);
  assert.ok(shifted(-200, -120), 'the run past the corner is copied into the frame at its top left');
  assert.ok(shifted(-200, 0) && shifted(0, -120), 'and past each seam, a period back on that axis');
  const xs = stampMarksList(planned.stamps).map(({ x }) => x), ys = stampMarksList(planned.stamps).map(({ y }) => y);
  assert.deepEqual(banded.wrapFrom, { x: (Math.min(...xs) + Math.max(...xs)) / 2 - 100, y: (Math.min(...ys) + Math.max(...ys)) / 2 - 60 });
  assert.notEqual(plan.head, program.head);
  assert.equal(plan.painted().head, plan.head);
});

/** A stroke across the page reserving `reserves`. */
const reservingStroke = (key: string, reserves: readonly { kind: 'region'; region: { kind: 'polygon'; rings: readonly ReturnType<typeof square>[] } }[]) => ({
  key, kind: 'stroke', subpaths: [[{ x: 20, y: 20 }, { x: 280, y: 280 }]], reserves, brush: { style: 'watercolor', brush: 'wash' }, diameterPx: 12, seed: key,
  charge: { kind: 'paint', mix: { parts: [{ pigment: '#335577', amount: 1 }], strength: 0.6 } },
} as const);

test('a prefix stroke and a fresh layer reserving the same area share one state of the masking fluid', () => {
  const reserve = () => [{ kind: 'region', region: { kind: 'polygon', rings: [square(100, 40)] } }] as const;
  const document: PaintingDocument = {
    widthPx: 300, heightPx: 300, paper: { color: '#ffffff', absorbency: 0.5 }, medium: 'watercolour',
    layers: [
      { key: 'first', washes: [{ key: 'lay', wetHistory: false, applications: [reservingStroke('a', reserve())] }] },
      { key: 'marks', washes: [{ key: 'strokes', wetHistory: false, applications: [reservingStroke('b', reserve()), reservingStroke('c', [])] }] },
    ],
  };
  paintingCanvasPrefix(painting({ default: () => ({ ...document, layers: document.layers.slice(0, 1) }) }), brushOf, { x0: 0, y0: 0, cell: 1, rows: 1, columns: 1 });
  const [a, b, c] = rootProgram(painting({ default: () => document })).entries;
  assert.ok(a.deposit.mask);
  assert.equal(a.deposit.mask, b.deposit.mask);
  assert.equal(c.deposit.mask, null);
});

test('strokes clipped to one outline share its compiled area, so marks feathered at a part make one region texture', () => {
  const rings = [square(100, 40)];
  const clipped = (key: string) => Object.assign({ clips: [{ region: { kind: 'polygon' as const, rings }, edge: { kind: 'feather' as const, widthPx: 3 } }] }, reservingStroke(key, []));
  const document: PaintingDocument = {
    widthPx: 300, heightPx: 300, paper: { color: '#ffffff', absorbency: 0.5 }, medium: 'watercolour',
    layers: [{ key: 'marks', washes: [{ key: 'strokes', wetHistory: false, applications: [clipped('a'), clipped('b')] }] }],
  };
  const [a, b] = rootProgram(painting({ default: () => document })).entries;
  assert.ok(a.deposit.within?.length);
  assert.equal(a.deposit.within[0], b.deposit.within?.[0]);
});
