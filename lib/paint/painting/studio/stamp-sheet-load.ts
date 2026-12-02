// stamp-sheet-load.ts: a sheet program's solve on the GPU, loaded before its first application lands: its compositor,
// targets and passes, its deposits' marks, its regions and brushed masks, its proxies, and its wet stages with their
// scratch reserved for the largest box any of them is given, so nothing grows mid-solve. Synchronous: it
// runs inside one of the owner's checks.
//
// A wet stage moves paint in a film laid out as the film's group is (film f is group f): `filmOf` says whose film a
// deposit or proxy is. A proxy is a deposit's water landing in another film (one with a wet history, the only paint
// that's ever open), planned here as a (deposit, film) pair.

import type { PaintMedium } from '#lib/paint/materials/models/paint-medium.ts';
import type { StampPixelBox } from '../models/stamp-blur-region.ts';
import type { CompiledStampBrushedMask } from '../models/stamp-brushed-mask.ts';
import type { CompiledStampDeposit } from '../models/stamp-paint-recipe-compile.ts';
import type { StampSheetProgram } from '../models/stamp-sheet-program.ts';
import { stampBoxUnion, stampPointBox, stampStageTexelsOf, type StampStage } from '../models/stamp-stage.ts';
import { stampSheetWetReach } from '../models/stamp-wet-reach.ts';
import { stampDepositWashLaw } from '../models/stamp-wet-landing.ts';
import { stampDepositWalled, type StampPaintMedia } from '../models/stamp-wetness.ts';
import { encodeStampBrushedMasks } from './stamp-brushed-mask-textures.ts';
import { loadStampDepositBank, type StampPaintBrushes } from './stamp-deposit-bank.ts';
import { createStampDepositDrawing, stampPaperTooth, type StampDepositBounds } from './stamp-deposit-drawing.ts';
import { stampBrushLaysTints, type StampPaintCompositor, type StampWashGroupLayer, type StampWashLayer } from './stamp-paint-compositor.ts';
import type { StampPaintGpuOwner, StampPaintGpuScope } from './stamp-paint-gpu-owner.ts';
import { stampSheetRegionCache } from './stamp-sheet-region-cache.ts';
import { encodeStampRegionTextures, type StampRegionCoverage, type StampRegionTexture } from './stamp-region-textures.ts';
import { stampSheetFieldPasses } from './stamp-sheet-field-passes.ts';
import { stampSheetReductions } from './stamp-sheet-reductions.ts';
import { createStampSheetTargets } from './stamp-sheet-targets.ts';
import { createStampGrowingUniformArena } from './stamp-uniform-arena.ts';
import { putStampWetPrepare, stampWetField } from './stamp-wet-field.ts';
import { STAMP_WET_STAGES } from './stamp-wet-stage-list.ts';
import type { StampWetWall } from './stamp-wet-stages.ts';

/**
 * What a solve loads from: its program as posed and painted, and the stage it's painted on (stampSheetSolvePlan's:
 * banded on a halo when it wraps), its compositor and media, its brushes and brushed masks.
 */
export type StampSheetLoadInput = {
  program: StampSheetProgram; stage: StampStage; compositor: StampPaintCompositor; media: StampPaintMedia<PaintMedium>; brushes: StampPaintBrushes;
  brushedMasks: readonly CompiledStampBrushedMask[];
  /** Whether its films are each painted in a target of their own, or one at a time in the working layer (a dry stream's). */
  filmTargets: 'each' | 'none';
  regionHolds: ((loaded: boolean) => void)[];
};

/** A deposit's water as it lands in `film`, another film than its own: `proxy` stands for it there. */
export type StampSheetProxy = { film: number; proxy: CompiledStampDeposit };

/** Uniform slots one step of a solve may take: its brushed masks' marks at load, else a landing's and its films' settling. */
const stampSheetSlots = (films: number, marks: number) => Math.max(128, 64 + 2 * films, 4 * marks + 16);

/** `input`'s solve loaded through `scope` (the solve's own), on `owner`'s targets it holds, its first work submitted. */
export function loadStampSheetSolve(owner: StampPaintGpuOwner, scope: StampPaintGpuScope, input: StampSheetLoadInput) {
  const { device } = scope, { program, stage, compositor, media, brushes, brushedMasks, filmTargets } = input;
  const posed = program.entries.map(({ deposit }) => deposit), prewets = program.washes.map(({ prewet }) => prewet);
  const wash = compositor.wash;
  if (!wash) throw new Error('stamp sheet: a sheet solve paints in pigment, whose compositor lays washes');
  const layouts = program.films.map(({ slots, name }, f): StampWashGroupLayer => {
    const layout = wash.group(f);
    if (layout.layers !== slots.paintLayers) throw new Error(`stamp sheet: film ${name} is laid out in ${slots.paintLayers} layers, and its compositor keeps ${layout.layers}`);
    return layout;
  });
  const filmOf = new Map(posed.map((deposit, k) => [deposit, program.washes[program.entries[k].wash].film]));
  const layoutOf = (deposit: CompiledStampDeposit) => {
    const film = filmOf.get(deposit);
    if (film === undefined) throw new Error(`stamp sheet: ${deposit.id} is no deposit or proxy of this solve`);
    return layouts[film];
  };
  const washLayer: StampWashLayer = {
    layersOf: (deposit) => layoutOf(deposit).layers, movedWgsl: (deposit) => layoutOf(deposit).movedWgsl, holdWgsl: (deposit) => layoutOf(deposit).holdWgsl,
  };

  const targets = createStampSheetTargets(owner, scope, stage, compositor, filmTargets === 'each' ? program.films.length : 0, posed.some((deposit) => stampBrushLaysTints(compositor, deposit.brush)));
  // Growing: a submit carries several steps (stamp-sheet-steps.ts), each sized here at most.
  const arena = createStampGrowingUniformArena(device, stampSheetSlots(program.films.length, brushedMasks.reduce((sum, { marks }) => sum + marks.length, 0)));
  const field = stampWetField(device, stage, { paper: targets.paper, rim: targets.rim, landing: targets.landing, scale: targets.scale }, targets.blank.view);
  const drawing = createStampDepositDrawing(device, {
    stage, compositor, arena, tipFootprint: brushes.tipFootprint,
    targets: {
      layer: targets.working, mask: targets.mask, cap: targets.cap, blurA: targets.blurA, blurB: targets.blurB, clip: targets.clip, blank: targets.blank, tints: targets.tints && { a: targets.tints.a.view, b: targets.tints.b.view },
      press: targets.press?.view ?? null, before: targets.before,
      wet: { field, touch: targets.touch.view, footprint: targets.footprint, fresh: targets.fresh },
    },
  });
  const stages = drawing.wash!.loadStages(STAMP_WET_STAGES, washLayer);

  // A deposit's water reaches into every film's paint, so its box is as wide as its stages reach in any film's medium.
  const filmMedia = [...new Set(program.films.map(({ medium }) => medium))];
  const wetReach = (deposit: CompiledStampDeposit, medium: PaintMedium, water: number) => stampSheetWetReach(filmMedia, deposit, medium, water);
  const bank = loadStampDepositBank(device, { stage, tipFootprint: brushes.tipFootprint, compositor, wetReach }, posed.map((deposit, k) => {
    const entry = program.entries[k];
    return {
      deposit, identity: deposit, brush: brushes.deposits.get(deposit)!, medium: entry.medium,
      wash: stampDepositWashLaw(deposit, entry.medium, program.washes[entry.wash].wetHistory, media),
    };
  }));
  // Each deposit landing by the wash law with water to give, in every other film that can hold open paint.
  const proxies = new Map(posed.flatMap((deposit): [CompiledStampDeposit, StampSheetProxy[]][] => {
    const water = media.waterOf(deposit), own = filmOf.get(deposit)!;
    if (!bank.get(deposit)?.wash || water <= 0 || deposit.action.kind === 'lift') return [];
    const others = program.films.flatMap(({ slots }, film) => (film !== own && slots.open !== null ? [film] : []));
    return [[deposit, others.map((film) => ({ film, proxy: { ...deposit, id: `${deposit.id}|film${film}`, action: { kind: 'water', water } } }))]];
  }));
  for (const list of proxies.values()) for (const { film, proxy } of list) filmOf.set(proxy, film);

  // Every stage's scratch, for the most any box it's given covers: a drying's is its deposits' together.
  const washed = posed.flatMap((deposit) => (bank.get(deposit)?.wash ? [bank.get(deposit)!.box] : []));
  const touched = washed.reduce<StampPixelBox | null>((box, each) => stampBoxUnion(box, each), null);
  if (touched) {
    const extent = { w: touched.w, h: touched.h, layers: Math.max(1, ...layouts.map(({ layers }) => layers)) };
    for (const loaded of [...stages.deposit, ...stages.drying]) loaded.reserve(extent);
  }

  // Each flood's barrier within its `within`s, each other deposit's `within`, each prewet's region, each fluid.
  const coverages: StampRegionCoverage[] = [];
  const coverageOf = <K,>(entries: readonly (readonly [K, StampRegionCoverage])[]) => entries.map(([key, coverage]) => [key, coverages.push(coverage) - 1] as const);
  const barriers = coverageOf(posed.flatMap((deposit) => (deposit.kind === 'flood' ? [[deposit, { area: deposit.flood.barrier, clips: deposit.within ?? [] }] as const] : [])));
  const withins = coverageOf(posed.flatMap((deposit) => {
    const [area, ...clips] = deposit.within ?? [];
    if (!area) return [];
    const loaded = bank.get(deposit);
    // Only a dry stamp reads its clip exclusively over the bank's measured contact box.
    const box = loaded?.box;
    const support = clips.length && loaded && !loaded.wash && deposit.kind !== 'flood' && !stage.wrapPeriods.x && !stage.wrapPeriods.y
      ? box && stampPointBox({ x: box.x - stage.margin, y: box.y - stage.margin, w: box.w, h: box.h }) : undefined;
    return [[deposit, { area, clips, support }] as const];
  }));
  const prewetAreas = coverageOf(prewets.flatMap((prewet, w) => (prewet ? [[w, { area: prewet.area, clips: [] }] as const] : [])));
  const fluids = [...posed.flatMap(({ mask }) => (mask ? [mask] : [])), ...prewets.flatMap((prewet) => (prewet?.held ? [prewet.held] : []))];
  const tooth = stampPaperTooth(program.paper, brushes.image, stage);
  const encoder = device.createCommandEncoder();
  const brushed = encodeStampBrushedMasks(device, encoder, drawing, brushedMasks, brushes.marks, tooth);
  const shared = filmTargets === 'none' ? stampSheetRegionCache(owner, stage, encoder, input.regionHolds) : undefined;
  const made = encodeStampRegionTextures(device, encoder, { stage, blank: targets.blank.view }, { coverages, fluids, brushed, shared });
  /** Clean films, dry paper everywhere and nothing seen since a drying: each prewet lands at its wash's start. */
  const restart = (into: GPUCommandEncoder) => {
    targets.clear(into);
    field.prepare(into, arena.slot((views) => putStampWetPrepare(views, { stage, preparation: null })), null, null);
  };
  restart(encoder);
  arena.flush();
  device.queue.submit([encoder.finish()]);
  arena.reset();
  const texturesOf = <K,>(indices: readonly (readonly [K, number])[]) => new Map(indices.map(([key, index]) => [key, made.coverages[index]]));
  const regions = { barriers: texturesOf(barriers), withins: texturesOf(withins), prewets: texturesOf(prewetAreas), fluids: made.fluids };

  /** The region `deposit` lands within: a flood's barrier, else its `within`; null for none or off the stage. */
  const barrierOf = (deposit: CompiledStampDeposit) => (deposit.kind === 'flood' ? regions.barriers.get(deposit) : regions.withins.get(deposit)) ?? null;
  // A wall's box is in stage texels, a region's in painting points.
  const walls = new WeakMap<StampRegionTexture, StampWetWall>();
  return {
    stage, compositor, targets, arena, field, drawing, stages, bank, tooth, layouts, wetReach, restart,
    reductions: stampSheetReductions(device, stage, arena, { core: targets.core.view, clip: targets.clip.view, paper: targets.paper.view, open: targets.open.view, blank: targets.blank.view }),
    passes: stampSheetFieldPasses(device, stage, arena, { paper: targets.paper.view, rim: targets.rim.view, open: targets.open.view, blank: targets.blank.view }),
    /** The proxies `deposit`'s water lands as in other films: none for a deposit giving no water by the wash law. */
    proxiesOf: (deposit: CompiledStampDeposit): readonly StampSheetProxy[] => proxies.get(deposit) ?? [],
    /** Wash `w`'s prewet region, null for none on the stage. */
    prewetRegion: (w: number) => regions.prewets.get(w) ?? null,
    /** A fluid's state as a region, null for none on the stage. */
    fluidOf: (mask: CompiledStampDeposit['mask']) => (mask ? regions.fluids.get(mask) ?? null : null),
    /** Where `deposit` may lay paint past its stamps, `clipped` to its wash's clip base or not. */
    boundsOf: (deposit: CompiledStampDeposit, clipped: boolean): StampDepositBounds => ({
      fluid: deposit.mask ? regions.fluids.get(deposit.mask) ?? null : null, within: deposit.kind === 'flood' || deposit.within ? { region: barrierOf(deposit) } : null, clipped,
    }),
    /** The wall `deposit` dries against (StampWetBank's wallOf): a walled flood's barrier, else its `within`. */
    wallOf: (deposit: CompiledStampDeposit): StampWetWall | null => {
      const region = stampDepositWalled(deposit) ? barrierOf(deposit) : regions.withins.get(deposit) ?? null;
      if (!region) return null;
      if (!walls.has(region)) walls.set(region, { view: region.view, box: stampStageTexelsOf(stage, region.box) });
      return walls.get(region)!;
    },
  };
}

export type StampSheetSolveGpu = ReturnType<typeof loadStampSheetSolve>;
