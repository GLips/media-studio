// painting-document-compile.ts: a selection of an evaluation's layers as the programs the wash solver runs
// (stamp-sheet-program.ts), one per sheet they lie on: a film per selected layer, its washes and
// applications in the sheet's order with their order times, the sheet's clock, each deposit planned at rest, with the
// digest of what each entry reads and the text of the sheet's head, which a solve chains its keys from;
// and the steps compositing them. A deposit's ID is made of keys, never places, and seeds its colour and
// water; its marks are its tip's seed's. Posing comes after (painting-pose.ts). Compiles are kept across evaluations
// by bytes.

import { redrawSeed, type RedrawToken } from '#lib/timing/drawings/models/drawing-schedule.ts';
import { stampBrushSizedDiameterOrThrow } from '#lib/paint/brush/models/stamp-brush-profile.ts';
import { PAINT_MEDIA, type PaintMedium } from '#lib/paint/materials/models/paint-medium.ts';
import type { PaintMixturePigment } from '#lib/paint/materials/models/paint-pigment.ts';
import { stampSheetStepsRimmed } from '#lib/paint/painting/models/stamp-card-relief.ts';
import { stampBrushedMasksUnder } from '#lib/paint/painting/models/stamp-brushed-mask.ts';
import { STAMP_KEPT_BYTES, stampPlacementsKept, withCanvasPlacements } from '#lib/paint/painting/models/stamp-deposit-placement.ts';
import { STAMP_CANVAS_MEMO_BYTES, createKeptByBytes } from '#lib/paint/painting/models/stamp-kept-memo.ts';
import type { StampPaintCostTally, StampPaintKept } from '#lib/paint/painting/models/stamp-paint-costs.ts';
import type { CompiledStampDeposit } from '#lib/paint/painting/models/stamp-paint-recipe-compile.ts';
import { rememberedOnce } from '#lib/paint/painting/models/stamp-remembered.ts';
import type { StampSheetCompositeStep, StampSheetEntry, StampSheetFilm, StampSheetPrewet, StampSheetProgram, StampSheetWash } from '#lib/paint/painting/models/stamp-sheet-program.ts';
import { createStampCanonicalScope, stampCanonicalDigest, stampCanonicalJson, type StampCanonicalScope } from '#lib/paint/painting/models/stamp-canonical.ts';
import { paintingDocumentReadCanvas } from './painting-canvas.ts';
import { compilePaintingArea } from './painting-area-compile.ts';
import { compilePaintingDeposit, compilePaintingFluid, type PaintingBrushOf, type PaintingClipCache, type PaintingFluid } from './painting-deposit-compile.ts';
import type { AnyApplication, Layer, LayerKey, NodeKey, Prewet, Wash } from './painting-document.ts';
import { paintingEntryReads, paintingSheetHead } from './painting-entry-reads.ts';
import { paintingMixPigments } from './painting-mix.ts';
import { PAINTING_REST_POSE, paintingPosesKept } from './painting-pose.ts';
import { paintingWashLifts } from './painting-pigment-slots.ts';
import { paintingGeometryBox } from './painting-footprint.ts';
import { paintingProblemsWithOrigins } from './painting-layer-origin.ts';
import { paintingApplicationOwner, paintingProblem, paintingProblemsError, type PaintingProblem } from './painting-problem.ts';
import { paintingReseeded } from './painting-reseed.ts';
import { paintingSheetOrders, paintingSheetWashEnds, paintingSheetWashes, type PaintingSheetOrder } from './painting-sheet-program.ts';
import type { PaintingEvaluation } from './painting-source.ts';
import { paintingFillBrushProblem } from './painting-paint-kits.ts';
import { paintingLayersUnder, paintingSheetName, type PaintingSheet, type PaintingTree } from './painting-tree.ts';

/** `medium` with its paint's spread held to `maxSpreadPx` at `diameter`: the medium one application lands by. */
export const paintingCappedMedium = (medium: PaintMedium, maxSpreadPx: number, diameter: number): PaintMedium =>
  ({ ...medium, wetting: { ...medium.wetting, spread: Math.min(medium.wetting.spread, maxSpreadPx / diameter) } });

/**
 * The ID of application `index` of `wash`, which seeds its deposit: its layer's, wash's and own keys, `#index` for one
 * without a key. Keys, so a layer left out or added reseeds no other; no key starts with `#`, so none takes another's.
 */
const paintingApplicationDepositId = (layer: LayerKey, wash: Wash, application: AnyApplication, index: number) => `${layer}/${wash.key}/${application.key ?? `#${index}`}`;

/** The ID naming a wash's prewet's reserves, as paintingApplicationDepositId names an application's. */
const paintingPrewetId = (layer: LayerKey, wash: Wash) => `${layer}/${wash.key}/#prewet`;

/** A prewet as its wash lays it at its start: its area, water and reserves. */
function compilePaintingPrewet(prewet: Prewet, id: string, owner: string, brushOf: PaintingBrushOf): StampSheetPrewet {
  const { mask, anchored } = compilePaintingFluid(id, prewet.reserves ?? [], [], brushOf);
  const water = prewet.water ?? 1;
  return { area: compilePaintingArea({ region: prewet.region }, `${owner}.prewet`), water: typeof water === 'number' ? { kind: 'constant', value: water } : water, held: mask, anchored };
}

/**
 * What an entry's key reads of what it compiled to: its stamps and dual stamps, and the marks of its fluid's brushed
 * masks and (at its wash's first entry) its prewet's. A document's one callable, a hand's curve, is in them.
 */
const paintingEntryMarks = (deposit: CompiledStampDeposit, prewet: StampSheetPrewet | null) => ({
  stamps: deposit.stamps, dualStamps: deposit.dualStamps,
  brushed: stampBrushedMasksUnder([deposit.mask, prewet?.held]).map(({ marks }) => marks.map(({ stamps, dualStamps }) => ({ stamps, dualStamps }))),
});

// An unclocked dry layer without sheet-wide reserves compiles from its own marks, film ordinal, medium and brushes.
// Its wash ordinal and node chain belong to the new selection and are rebound on a hit.
type DryLayerCompile = { brushOf: PaintingBrushOf; medium: PaintMedium; film: number; entries: StampSheetEntry[] };
const canvasLayers = new WeakMap<Layer, DryLayerCompile>();
const canvasClips: PaintingClipCache = new WeakMap();

/**
 * `order`, a sheet's order in `evaluation`, as its program at rest, brushes resolved by `brushOf`, each boiling layer
 * reseeded for its token in `tokens` (paintingLayerTokens'), its entries' digests reading lists already met in `scope`.
 */
function compilePaintingSheet(evaluation: PaintingEvaluation, order: PaintingSheetOrder, brushOf: PaintingBrushOf, { tokens, costs, scope, canvasPrefix }: {
  tokens: ReadonlyMap<number, RedrawToken>; costs: StampPaintCostTally | undefined; scope: StampCanonicalScope; canvasPrefix: boolean;
}): StampSheetProgram {
  const { document: paintingDocument, tree } = evaluation;
  const tokenOf = (sheetLayer: number) => tokens.get(order.layers[sheetLayer].layer);
  const reads = paintingEntryReads(tree, order), washEnds = paintingSheetWashEnds(order);
  const sheetWashes = paintingSheetWashes(tree, order);
  const washIndex = new Map(sheetWashes.map(({ layer, wash }, w) => [`${layer}/${wash}`, w]));
  const films = order.layers.map(({ layer, medium, slots }): StampSheetFilm => {
    const place = tree.layers[layer], pigments: Record<string, PaintMixturePigment> = {};
    for (const wash of place.node.washes) {
      const applications: readonly AnyApplication[] = wash.applications;
      for (const { charge } of applications) if (charge.kind === 'paint') for (const pigment of paintingMixPigments(charge.mix)) pigments[pigment.id] = pigment;
    }
    return { medium: PAINT_MEDIA[medium], mixing: { kind: 'pigment', medium: PAINT_MEDIA[medium], pigments }, slots, name: place.node.key };
  });
  const washes = sheetWashes.map(({ layer, place, node }): StampSheetWash => {
    // A checked document clips only to an earlier wash with applications, so it's on this sheet.
    const wet = node.wetHistory !== false, clipTo = node.clipTo === undefined ? null : washIndex.get(`${layer}/${place.node.washes.findIndex(({ key }) => key === node.clipTo)}`)!;
    const token = tokenOf(layer), address = paintingPrewetId(place.node.key, node), id = token === undefined ? address : redrawSeed(address, token);
    const prewet = wet && node.prewet ? compilePaintingPrewet(paintingReseeded(node.prewet, token), id, node.key, brushOf) : null;
    const compiled: StampSheetWash = { film: layer, name: node.key, prewet, rim: wet ? node.rim ?? 1 : 0, clipTo, wetHistory: wet, origin: node.clock?.origin ?? null };
    if (paintingWashLifts(node)) compiled.lifts = true;
    return compiled;
  });
  const reusable = order.layers.map(({ layer, medium }, film) => {
    const { node } = tree.layers[layer], known = canvasLayers.get(node);
    if (tokens.has(layer) || (!canvasPrefix && !known)) return null;
    if (known?.film === film && known.medium === PAINT_MEDIA[medium] && known.brushOf === brushOf) return known;
    if (!canvasPrefix || !node.washes.every(wash => wash.wetHistory === false && !wash.clock
      && wash.applications.every(application => !application.reserves?.length))) return null;
    const made: DryLayerCompile = { brushOf, film, medium: PAINT_MEDIA[medium], entries: [] };
    canvasLayers.set(node, made);
    return made;
  });
  const positions = order.layers.map(() => 0), fluids = new Map<string, PaintingFluid>();
  const clips: PaintingClipCache = reusable.some(Boolean) ? canvasClips : new WeakMap();
  const entries = order.entries.map((entry, k): StampSheetEntry => {
    const { node } = tree.layers[order.layers[entry.layer].layer], wash: Wash = node.washes[entry.wash], token = tokenOf(entry.layer);
    const w = washIndex.get(`${entry.layer}/${entry.wash}`)!, position = positions[entry.layer]++;
    const previous = reusable[entry.layer], found = previous?.entries[position];
    if (found) return { ...found, wash: w, chain: entry.chain };
    const application: AnyApplication = paintingReseeded(wash.applications[entry.application], token);
    const owner = paintingApplicationOwner(wash, application, entry.application);
    const address = paintingApplicationDepositId(node.key, wash, application, entry.application), id = token === undefined ? address : redrawSeed(address, token);
    const { deposit, anchors } = compilePaintingDeposit(application, owner, { id, wet: washes[w].wetHistory, medium: films[entry.layer].medium, brushOf, fluids, clips });
    const { medium } = films[entry.layer], { charge } = application, firstOfWash = washEnds.first[k];
    const capped = charge.kind === 'paint' && charge.maxSpreadPx !== undefined ? paintingCappedMedium(medium, charge.maxSpreadPx, stampBrushSizedDiameterOrThrow(application.brush, application.diameterPx, brushOf)) : medium;
    const marks = paintingEntryMarks(deposit, firstOfWash ? washes[w].prewet : null);
    costs?.count('stamps compiled', deposit.stamps.length + deposit.dualStamps.length);
    const digesting = costs?.timing('digest'), digest = stampCanonicalDigest({ reads: reads[k].datum, marks, boil: token }, { scope });
    digesting?.();
    const made: StampSheetEntry = {
      wash: w, name: owner, deposit, medium: capped, on: 'on' in application ? application.on ?? null : null, bloom: 'effect' in application && application.effect === 'bloom',
      chain: entry.chain, orderTime: entry.orderTime, at: application.at ?? null, anchors,
      digest, pose: PAINTING_REST_POSE,
    };
    if (previous) previous.entries[position] = made;
    return made;
  });
  return {
    name: `${evaluation.source}, ${paintingSheetName(order.sheet)}`, width: paintingDocument.widthPx, height: paintingDocument.heightPx, paper: order.sheet.paper, edge: order.sheet.edge, card: order.sheet.card, water: PAINT_MEDIA[order.sheet.water],
    clock: order.clock, wrap: paintingDocument.wrap ?? null, films, washes, entries, head: stampCanonicalJson(paintingSheetHead(paintingDocument, order)),
  };
}

/**
 * One sheet a selection paints: its record, the layers on it the selection holds (ordinals in `PaintingTree.layers`,
 * back to front, film f being the f-th), the nodes moving it whole (PaintingSheetOrder's `ownerChain`), and its
 * program at rest.
 */
export type PaintingSheetCompiled = {
  readonly sheet: PaintingSheet; readonly layers: readonly number[]; readonly ownerChain: readonly number[]; readonly program: StampSheetProgram;
};

/**
 * What a selection paints: the tree it was compiled from, which its chains' ordinals index; the root's sheet first,
 * its paper the ground whether or not the selection holds a layer on it, then each own sheet it holds a layer of, in
 * document order; and its composite's steps.
 */
export type PaintingSelectionCompiled = { readonly tree: PaintingTree; readonly sheets: readonly PaintingSheetCompiled[]; readonly steps: readonly StampSheetCompositeStep[] };

/** The node a composite step paints for: a card's or rim's sheet's owner, a film's layer. */
export function paintingStepNode({ tree, sheets }: PaintingSelectionCompiled, step: StampSheetCompositeStep): NodeKey {
  const { sheet, layers } = sheets[step.sheet];
  // A card or rim is an own sheet's: the root's paper is the ground, laid apart, never a step.
  return step.kind === 'film' ? tree.layers[layers[step.film]].node.key : sheet.owner!;
}

/**
 * The composite steps (indices in `compiled.steps`) painting what `key` holds: films of the layers it is or holds, and
 * cards and rims of sheets owned by it or by a node under it.
 */
export function paintingNodeSteps(compiled: PaintingSelectionCompiled, key: NodeKey): number[] {
  return compiled.steps.flatMap((step, index) => {
    const node = paintingStepNode(compiled, step);
    return node === key || compiled.tree.byKey.get(node)!.groups.includes(key) ? [index] : [];
  });
}

/**
 * What a selection's compile is told: `layers`, the layers and groups selected (all when left out); `redraw`, boil
 * tokens by the key of the layer or group boiling, the innermost naming a layer winning. A reseeded
 * layer keys its entries by the token, including wet effects seeded by the deposit ID.
 */
export type PaintingSelectionCompileOptions = { readonly layers?: readonly NodeKey[]; readonly redraw?: ReadonlyMap<NodeKey, RedrawToken>; readonly costs?: StampPaintCostTally };

/** Each layer `redraw` boils, by its ordinal in `tree.layers`, at its token (PaintingSelectionCompileOptions'). */
function paintingLayerTokens(tree: PaintingTree, selected: ReadonlySet<number>, redraw?: ReadonlyMap<NodeKey, RedrawToken>): ReadonlyMap<number, RedrawToken> {
  if (!redraw?.size) return new Map();
  return new Map([...selected].toSorted((a, b) => a - b).flatMap((layer) => {
    const { node, groups } = tree.layers[layer];
    const token = [node.key, ...groups.toReversed()].map((key) => redraw.get(key)).find((each) => each !== undefined);
    return token !== undefined ? [[layer, token] as const] : [];
  }));
}

/**
 * The layers `keys` name (layers, and every layer under a group), as ordinals in `tree.layers`; every layer when
 * left out. Throws on a key naming no layer or group.
 */
export function paintingSelectedLayers(tree: PaintingTree, keys?: readonly NodeKey[]): ReadonlySet<number> {
  if (!keys) return new Set(tree.layers.keys());
  return new Set(keys.flatMap((key) => {
    const place = tree.byKey.get(key);
    if (!place) throw new Error(`painting: ${key} names no layer or group to paint`);
    return paintingLayersUnder(tree, place).map((layer) => tree.layers.indexOf(layer));
  }));
}

/**
 * The most bytes the compiled selections kept across evaluations hold (paintingSelectionBytes), least recently used
 * given up first; kept for good, a render reaching light after light would fill its page's heap. Below one frame's
 * selections every frame compiles them all again: a large shot's frame between two lights reckons 2.4 GiB.
 */
export const PAINTING_SELECTIONS_KEPT_BYTES = 2.5 * 2 ** 30;

/** What a compiled entry holds besides its marks, in bytes, roughly: its deposit's areas, fluid and fields. */
const PAINTING_ENTRY_BYTES = 4096;

/**
 * What `compiled` holds, in bytes, roughly: each of its programs' marks (stamps, dual stamps and its fluids' brushed
 * marks) as kept stamps, and its entries. Marks two selections share (a placement both found) are counted in each.
 */
function paintingSelectionBytes({ sheets }: PaintingSelectionCompiled): number {
  let marks = 0, entries = 0;
  for (const { program } of sheets) {
    entries += program.entries.length;
    for (const { deposit } of program.entries) marks += deposit.stamps.length + deposit.dualStamps.length;
    const brushed = stampBrushedMasksUnder([...program.entries.map(({ deposit }) => deposit.mask), ...program.washes.map(({ prewet }) => prewet?.held)]);
    for (const mask of brushed) for (const { stamps, dualStamps } of mask.marks) marks += stamps.length + dualStamps.length;
  }
  return STAMP_KEPT_BYTES * marks + PAINTING_ENTRY_BYTES * entries;
}

/** Compiled selections by evaluation, brushes, and the layers selected with their boil tokens: one program a sheet while kept, so its poses are met again. */
const selectionsKept = createKeptByBytes<string, PaintingSelectionCompiled>(PAINTING_SELECTIONS_KEPT_BYTES, STAMP_CANVAS_MEMO_BYTES);

/** The ids naming evaluations and brushOfs in selectionsKept's keys: an object's for its life. */
const evaluationIds = new WeakMap<PaintingEvaluation, number>(), brushOfIds = new WeakMap<PaintingBrushOf, number>();
let idsGiven = 0;
const idOf = <O extends object>(ids: WeakMap<O, number>, of: O) => rememberedOnce(ids, of, () => idsGiven++);

/** What the page's painting memos keep now: compiled selections, posed programs and placements, each how many and their bytes. */
export const paintingMemosKept = (): StampPaintKept => ({ compiled: selectionsKept.held(), posed: paintingPosesKept(), placed: stampPlacementsKept() });

/**
 * The selected layers of `evaluation`, each sheet they lie on compiled at rest. A film comes where its layer does; a
 * card where its owner does, before every node under it, so a nested sheet lies on its parent's card; a rim after its
 * sheet's last film. Kept as PAINTING_SELECTIONS_KEPT_BYTES holds.
 */
export function compilePaintingSelection(evaluation: PaintingEvaluation, brushOf: PaintingBrushOf, { layers, redraw, costs }: PaintingSelectionCompileOptions = {}): PaintingSelectionCompiled {
  const { selected, tokens, key } = paintingSelectionKept(evaluation, brushOf, { layers, redraw });
  const known = selectionsKept.get(key);
  costs?.count(known ? 'selection hits' : 'selections compiled');
  if (known) return known;
  const compiled = compileSelectedLayers(evaluation, brushOf, selected, tokens, costs);
  selectionsKept.set(key, compiled, paintingSelectionBytes(compiled) + 2 * key.length, paintingDocumentReadCanvas(evaluation.document));
  return compiled;
}

/**
 * compilePaintingSelection's compile, kept nowhere: for a process preparing drawings for another to paint (a render's
 * Node side), which would otherwise hold each until the memo's budget, meeting none again.
 */
export function compilePaintingSelectionUnkept(evaluation: PaintingEvaluation, brushOf: PaintingBrushOf, { layers, redraw, costs, canvasPrefix = false }: PaintingSelectionCompileOptions & { canvasPrefix?: boolean } = {}): PaintingSelectionCompiled {
  const selected = paintingSelectedLayers(evaluation.tree, layers);
  return compileSelectedLayers(evaluation, brushOf, selected, paintingLayerTokens(evaluation.tree, selected, redraw), costs, canvasPrefix);
}

/** The layers a selection's options pick, their boil tokens, and the key its compile is kept under. */
function paintingSelectionKept(evaluation: PaintingEvaluation, brushOf: PaintingBrushOf, { layers, redraw }: PaintingSelectionCompileOptions) {
  const selected = paintingSelectedLayers(evaluation.tree, layers), tokens = paintingLayerTokens(evaluation.tree, selected, redraw);
  const key = `${idOf(evaluationIds, evaluation)}|${idOf(brushOfIds, brushOf)}|${[...selected].toSorted((a, b) => a - b).join(',')}|${JSON.stringify([...tokens])}`;
  return { selected, tokens, key };
}

/**
 * Keeps `compiled`, made elsewhere (a render's Node side) for `evaluation` with brushes `brushOf` resolves and the
 * selection `options` picks, as compilePaintingSelection would have kept its own, so asking for it compiles nothing.
 */
export function adoptPaintingSelection(evaluation: PaintingEvaluation, brushOf: PaintingBrushOf, options: PaintingSelectionCompileOptions, compiled: PaintingSelectionCompiled): void {
  const { key } = paintingSelectionKept(evaluation, brushOf, options);
  selectionsKept.set(key, compiled, paintingSelectionBytes(compiled) + 2 * key.length, paintingDocumentReadCanvas(evaluation.document));
}

/**
 * Each fill of the `selected` layers whose brush, as `brushOf` resolves it, can't plan it (paintingFillBrushProblem):
 * the check's rule, held here too for an evaluation no check saw with kits (a scene's values, in a bundle).
 */
function paintingFillBrushProblems(tree: PaintingTree, selected: ReadonlySet<number>, brushOf: PaintingBrushOf): PaintingProblem[] {
  return [...selected].flatMap((layer) => tree.layers[layer].node.washes.flatMap((wash) => wash.applications.flatMap((application: AnyApplication, i) => {
    if (application.kind !== 'fill') return [];
    const problem = paintingFillBrushProblem(application.brush, application.diameterPx, brushOf);
    return problem ? [paintingProblem('error', paintingApplicationOwner(wash, application, i), problem.field, problem.message, paintingGeometryBox(application, application.diameterPx))] : [];
  })));
}

function compileSelectedLayers(
  evaluation: PaintingEvaluation, brushOf: PaintingBrushOf, selected: ReadonlySet<number>, tokens: ReadonlyMap<number, RedrawToken>, costs: StampPaintCostTally | undefined, canvasPrefix = false,
): PaintingSelectionCompiled {
  const { tree } = evaluation;
  // Refused whole, by owner, before any deposit is planned: the planner refuses one alone, naming no application.
  const unplannable = paintingFillBrushProblems(tree, selected, brushOf);
  if (unplannable.length) throw paintingProblemsError(evaluation.source, paintingProblemsWithOrigins(evaluation.document, unplannable));
  // Entries share clip outlines by the thousand; nothing is written to a document or its compile while this one runs.
  const scope = createStampCanonicalScope();
  const sampled = canvasPrefix || paintingDocumentReadCanvas(evaluation.document);
  const sheets = paintingSheetOrders(tree, selected, brushOf).flatMap((order, s): PaintingSheetCompiled[] => {
    if (s > 0 && order.layers.length === 0) return [];
    const program = withCanvasPlacements(sampled, () => compilePaintingSheet(evaluation, order, brushOf, { tokens, costs, scope, canvasPrefix }));
    return [{ sheet: order.sheet, layers: order.layers.map(({ layer }) => layer), ownerChain: order.ownerChain, program }];
  });
  const steps = tree.nodes.flatMap((place): StampSheetCompositeStep[] => {
    const sheet = sheets.findIndex((compiled) => compiled.sheet === place.sheet);
    if (sheet < 0) return [];
    const placed: StampSheetCompositeStep[] = place.sheet.owner === place.node.key ? [{ kind: 'card', sheet }] : [];
    const film = place.kind === 'layer' ? sheets[sheet].layers.indexOf(tree.layers.indexOf(place)) : -1;
    if (film >= 0) placed.push({ kind: 'film', sheet, film });
    return placed;
  });
  return { tree, sheets, steps: stampSheetStepsRimmed(steps, (sheet) => sheets[sheet].sheet.card.rim) };
}
