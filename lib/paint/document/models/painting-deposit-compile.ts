// painting-deposit-compile.ts: one application of a checked document as the engine's deposit (CompiledStampDeposit),
// its marks planned at rest by its tip's seed: stroke, stamps or fill; its charge as an action; its clips as `within`
// areas; its reserves as masking fluid and its resists as wax over it; and what of those stays on the paper when its
// layer is posed. A prewet's reserves compile the same way.
//
// A fill of several outer rings floods (or shades) each, its seed suffixed by the ring after the first, and lands as
// one deposit within its ringed area, so holes stay bare.

import type { BrushRef, StampBrush } from '#lib/paint/brush/models/stamp-brush.ts';
import { stampBrushSizedDiameterOrThrow } from '#lib/paint/brush/models/stamp-brush-profile.ts';
import type { StampStrokePoint } from '#lib/paint/brush/models/stamp-placement.ts';
import type { PaintMaterial } from '#lib/paint/materials/models/paint-material.ts';
import type { PaintMedium } from '#lib/paint/materials/models/paint-medium.ts';
import type { CompiledStampArea } from '#lib/paint/painting/models/stamp-area.ts';
import { compileStampBrushedMask } from '#lib/paint/painting/models/stamp-brushed-mask.ts';
import { compileDeposit } from '#lib/paint/painting/models/stamp-deposit-compile.ts';
import { stampFillPartsJoined, type StampFillApplication } from '#lib/paint/painting/models/stamp-fill.ts';
import type { StampMark, StampMarkGeometry } from '#lib/paint/painting/models/stamp-marks.ts';
import { compilePaintAction, compileWashAction, mapStampPaintField, type CompiledStampAction, type StampRecipeWashAction } from '#lib/paint/painting/models/stamp-paint-action.ts';
import type { StampSeededPaintField } from '#lib/paint/painting/models/stamp-paint-field.ts';
import type { CompiledStampDeposit, CompiledStampMask } from '#lib/paint/painting/models/stamp-paint-recipe-compile.ts';
import type { StampResolvedGeometry } from '#lib/paint/painting/models/stamp-paint-recipe-types.ts';
import type { StampSheetAnchors } from '#lib/paint/painting/models/stamp-sheet-program.ts';
import { compilePaintingArea, paintingFloodEdge, paintingOuterRings, paintingRegionRings } from './painting-area-compile.ts';
import type { AnyApplication, Amount, Charge, Clip, FillGeometry, Footprint, MarkFootprint, Mix, Resist, Subpath } from './painting-document.ts';
import { paintingMixture } from './painting-mix.ts';

/**
 * The brush a document's ref names, resolved from its kit; throws for one it lacks. Compiles are kept by its
 * identity (compilePaintingSelection), and poses by the programs they make: hold one for an evaluation's life, or
 * every call compiles and poses anew.
 */
export type PaintingBrushOf = (ref: BrushRef) => StampBrush;

const paintingMixMaterial = (mix: Mix): PaintMaterial => ({ kind: 'mixture', ...paintingMixture(mix) });

/** A share, constant or a field, as a field. */
const paintingAmountField = (amount: Amount): StampSeededPaintField<number> => (typeof amount === 'number' ? { kind: 'constant', value: amount } : amount);

/** `charge` as the recipe action compileWashAction checks. */
function paintingAction(charge: Charge): StampRecipeWashAction {
  if (charge.kind === 'water') return { kind: 'water', water: charge.water };
  if (charge.kind === 'lift') return { kind: 'lift', strength: charge.strength };
  const material = 'parts' in charge.mix ? { kind: 'constant' as const, value: paintingMixMaterial(charge.mix) } : mapStampPaintField(charge.mix, paintingMixMaterial);
  return { kind: 'paint', material, ...(charge.water !== undefined && { water: charge.water }), ...(charge.burnish && { burnish: true }) };
}

/** A stroke's subpaths as one path, each after the first starting with a pen-up. */
const paintingStrokePath = (subpaths: readonly Subpath[]): StampStrokePoint[] =>
  subpaths.flatMap((subpath, i) => subpath.map((point, j) => (i > 0 && j === 0 ? { ...point, lift: true } : point)));

/** A mark's footprint (a reserve or a wax stroke) as a mark, placed from its seed. */
function paintingFootprintMark(footprint: MarkFootprint, brushOf: PaintingBrushOf): StampMark {
  const geometry: StampMarkGeometry = footprint.kind === 'stroke'
    ? { kind: 'stroke', path: paintingStrokePath(footprint.subpaths), ...(footprint.hand && { hand: footprint.hand }) }
    : { kind: 'stamps', at: footprint.placements };
  return { key: footprint.seed, brush: brushOf(footprint.brush), diameter: stampBrushSizedDiameterOrThrow(footprint.brush, footprint.diameterPx, brushOf), geometry };
}

/** What reserves and resists compile to: the fluid's latest op over those before it, and its ops that stay on the paper. */
export type PaintingFluid = { mask: CompiledStampMask | null; anchored: Set<CompiledStampMask> };

/** `reserves` as masking fluid, then `resists` as wax over it, each footprint an op of its own named `${id}/…`. */
export function compilePaintingFluid(id: string, reserves: readonly Footprint[], resists: readonly Resist[], brushOf: PaintingBrushOf): PaintingFluid {
  const anchored = new Set<CompiledStampMask>();
  let mask: CompiledStampMask | null = null;
  const lay = (op: CompiledStampMask, footprint: Footprint | MarkFootprint) => {
    if (footprint.anchor === 'paper') anchored.add(op);
    mask = op;
  };
  reserves.forEach((footprint, i) => {
    const opId = `${id}/reserves[${i}]`;
    lay(footprint.kind === 'region'
      ? { id: opId, under: mask, kind: 'mask', area: compilePaintingArea({ region: footprint.region, ...(footprint.edge && { edge: footprint.edge }) }, opId) }
      : { id: opId, under: mask, kind: 'brushed', brushed: compileStampBrushedMask(opId, [paintingFootprintMark(footprint, brushOf)], null) }, footprint);
  });
  resists.forEach(({ footprints, amount }, i) => footprints.forEach((footprint, j) => {
    const opId = `${id}/resists[${i}].footprints[${j}]`;
    // Wax of no amount keeps all the contact: nothing to lay.
    if (amount > 0) lay({ id: opId, under: mask, kind: 'brushed', brushed: compileStampBrushedMask(opId, [paintingFootprintMark(footprint, brushOf)], { amount }) }, footprint);
  }));
  return { mask, anchored };
}

/** What an application compiles to: its deposit at rest, and what of it stays on the paper when posed. */
export type PaintingCompiledDeposit = { deposit: CompiledStampDeposit; anchors: StampSheetAnchors };

/**
 * Where an application compiles: its deposit's ID, whether its wash keeps a wet history, and how brushes resolve.
 * `fluids`: a sheet's reserves compiled so far by their JSON, so marks reserving the same areas share one state of
 * the fluid: the GPU makes a texture per state, and thousands of marks each stopping at the same parts overran it.
 */
export type PaintingDepositSetting = { id: string; wet: boolean; medium: PaintMedium; brushOf: PaintingBrushOf; fluids?: Map<string, PaintingFluid>; clips?: PaintingClipCache };

/**
 * Clips compiled once per sheet, by their rings' identity and the rest of them: marks feathered at one outline each
 * clip to it, and the GPU makes a region texture per compiled area, so a clip each would run past its budget.
 */
export type PaintingClipCache = WeakMap<object, Map<string, CompiledStampArea>>;

function applicationClip(clip: Clip, what: string, cache: PaintingClipCache | undefined): CompiledStampArea {
  if (!cache) return compilePaintingArea(clip, what);
  // A polygon made afresh per mark from one outline still holds that outline's rings.
  const shape: object = 'rings' in clip.region ? clip.region.rings : clip.region;
  const byRest = cache.get(shape) ?? cache.set(shape, new Map()).get(shape)!;
  const key = JSON.stringify([clip.region.kind, clip.edge, clip.boundaries, clip.anchor]), known = byRest.get(key) ?? compilePaintingArea(clip, what);
  byRest.set(key, known);
  return known;
}

/** `application`'s masking fluid, shared through `fluids` with any earlier application reserving the same and resisting nothing. */
function applicationFluid(application: AnyApplication, { id, brushOf, fluids }: PaintingDepositSetting): PaintingFluid {
  const reserves = application.reserves ?? [], resists = application.resists ?? [];
  if (!fluids || resists.length || !reserves.length) return compilePaintingFluid(id, reserves, resists, brushOf);
  const key = JSON.stringify(reserves), known = fluids.get(key) ?? compilePaintingFluid(id, reserves, [], brushOf);
  fluids.set(key, known);
  return known;
}

/**
 * `application` of a checked document compiled at rest, `owner` naming it in errors; throws on what compileDeposit
 * refuses. A lift compiles as a wash's does wherever it's laid, an eraser in a direct wash too: it acts on the paper.
 */
export function compilePaintingDeposit(application: AnyApplication, owner: string, setting: PaintingDepositSetting): PaintingCompiledDeposit {
  const { id, wet, brushOf } = setting;
  const brush = brushOf(application.brush), action = paintingAction(application.charge);
  const tool = { brush, diameter: stampBrushSizedDiameterOrThrow(application.brush, application.diameterPx, brushOf), ...(application.charge.kind === 'paint' && application.charge.opacityCap !== undefined && { opacity: application.charge.opacityCap }) };
  const fluid = applicationFluid(application, setting);
  const clips = (application.clips ?? []).map((clip, i) => applicationClip(clip, `${owner}.clips[${i}]`, setting.clips));
  const anchoredClips = new Set((application.clips ?? []).flatMap((clip, i) => (clip.anchor === 'paper' ? [i] : [])));
  const compiledAction = (draws: readonly number[]): CompiledStampAction => (wet || action.kind !== 'paint' ? compileWashAction(id, action, brush, draws) : compilePaintAction(id, action, brush, draws));
  const compile = (geometry: StampResolvedGeometry, seed: string, within: readonly CompiledStampArea[]) =>
    compileDeposit(id, { kind: 'deposit', name: { items: [], id, keys: [] }, provenance: [], geometry, tool, action, mask: null }, compiledAction, fluid.mask, seed, within.length ? within : undefined, setting.medium);
  const anchors = { within: anchoredClips, masks: fluid.anchored };
  if (application.kind === 'stroke') {
    const path = paintingStrokePath(application.subpaths);
    return { deposit: compile({ kind: 'stroke', path, ...(application.hand && { hand: application.hand }) }, application.seed, clips), anchors };
  }
  if (application.kind === 'stamps') return { deposit: compile({ kind: 'stamps', at: application.placements }, application.seed, clips), anchors };
  return { deposit: paintingFillDeposit(application, owner, brush, clips, compile), anchors };
}

/**
 * A fill: each outer ring laid by its own placement, joined into one deposit. A flood stops at the ringed area as its
 * barrier, walled unless its outline bleeds; strokes land within it.
 */
function paintingFillDeposit(
  fill: FillGeometry & { readonly seed: string }, owner: string, brush: StampBrush, clips: readonly CompiledStampArea[],
  compile: (geometry: StampResolvedGeometry, seed: string, within: readonly CompiledStampArea[]) => CompiledStampDeposit,
): CompiledStampDeposit {
  const area = compilePaintingArea(fill.area, `${owner}.area`), { edge } = fill.area;
  const laying = fill.laying ?? (brush.media === 'dry' ? undefined : { kind: 'flood' as const });
  const application: StampFillApplication | undefined = laying?.kind === 'flood'
    ? { kind: 'flood', edge: paintingFloodEdge(edge), ...(laying.reach && { reach: laying.reach }) }
    : laying;
  const flooded = application?.kind === 'flood';
  const within = flooded ? clips : [...clips, area];
  const parts = paintingOuterRings(paintingRegionRings(fill.area.region)).map((ring, i) => compile({
    kind: 'fill', region: { kind: 'polygon', points: ring }, ...(application && { application }), ...(fill.direction !== undefined && { direction: fill.direction }),
    ...(fill.load !== undefined && { load: paintingAmountField(fill.load) }),
  }, i ? `${fill.seed}|ring${i}` : fill.seed, within));
  return stampFillPartsJoined(parts, area);
}
