// stamp-sheet-dry-stream.ts: a sheet whose every entry is laid dry, solved whole as one stream: its films painted
// one at a time in the one working layer, each kept as it ends, with no film targets, swaps, checkpoints or steps
// awaited an entry. Its decisions are the schedule's own (models/stamp-sheet-schedule.ts), made without the GPU, as
// a direct entry reads nothing back.
//
// A dry stream holds its films in program order (stampSheetDryStream), so a film is never returned to: gouache's
// pickup, reading the layer before a stroke, reads its own film's paint as the run's would.

import type { PaintMedium } from '#lib/paint/materials/models/paint-medium.ts';
import type { TraceNesting } from '#lib/platform/trace/models/trace-recorder.ts';
import type { StampPaintCostTally } from '../models/stamp-paint-costs.ts';
import { stampSheetWashSpans, type StampSheetProgram } from '../models/stamp-sheet-program.ts';
import {
  stampSheetDecided, stampSheetDecisionOf, stampSheetDrawn, stampSheetEntryFrom, stampSheetPainted, stampSheetSceneOf, stampSheetSolveStart, stampSheetWashStart,
  type StampSheetBegun, type StampSheetDecision, type StampSheetLandingDecided,
} from '../models/stamp-sheet-schedule.ts';
import { stampDepositWashLaw } from '../models/stamp-wet-landing.ts';
import type { StampPaintMedia } from '../models/stamp-wetness.ts';
import { clearStampTarget } from './stamp-paint-gpu.ts';
import type { StampPaintGpuOwner } from './stamp-paint-gpu-owner.ts';
import { createStampSheetClips } from './stamp-sheet-clips.ts';
import { holdStampSheetFilms, keepStampSheetFilm, type StampSheetFilmKept } from './stamp-sheet-films.ts';
import type { StampSheetSolveGpu } from './stamp-sheet-load.ts';

/** Deposits a submit carries at most: few enough submits to cost little, small enough to keep the GPU fed. */
const STAMP_DRY_STREAM_DEPOSITS_A_SUBMIT = 512;

/**
 * Whether `program`, solved whole, is a dry stream: no clock, wrap, pose, prewet, clip or lift; every entry laid dry
 * by `media` and waiting on no wetness; its films painted in order, each over one run of entries.
 */
export function stampSheetDryStream(program: StampSheetProgram, media: StampPaintMedia<PaintMedium>): boolean {
  const { clock, wrap, washes, entries } = program;
  if ((clock.kind !== 'none' && clock.kind !== 'never') || wrap) return false;
  if (washes.some(({ prewet, clipTo, wetHistory, lifts }) => prewet || clipTo !== null || wetHistory || lifts)) return false;
  let film = 0;
  return entries.every(({ wash, deposit, medium, on, bloom, orderTime, at }) => {
    const own = washes[wash].film;
    if (own < film || on || bloom || orderTime !== null || at !== null || deposit.rest || deposit.action.kind !== 'paint') return false;
    film = own;
    return !stampDepositWashLaw(deposit, medium, false, media);
  });
}

/**
 * `program`, a dry stream (stampSheetDryStream), solved whole on `gpu` (loaded without film targets): each film kept
 * under `filmKey` as it ends, and each entry's decision. Its encoding and the wait for WebGPU's check after it are timed
 * into `costs`.
 */
export function solveStampSheetDryStream(
  owner: StampPaintGpuOwner, program: StampSheetProgram, gpu: StampSheetSolveGpu, filmKey: string, { trace, costs }: { trace: TraceNesting; costs: StampPaintCostTally | null },
): Promise<{ films: StampSheetFilmKept[]; decisions: StampSheetDecision[] }> {
  const { clock, washes, entries } = program, { targets, arena, drawing, bank } = gpu, device = owner.device;
  const { first, last } = stampSheetWashSpans(program), clips = createStampSheetClips(program, targets, gpu.passes);
  let state = stampSheetSolveStart(program.films.length, washes.length);
  const decisions: StampSheetDecision[] = [], films: StampSheetFilmKept[] = [], releases: (() => void)[] = [];
  // Held until the solve ends: a cache entry is safe only while the encoder that made it is open, and a stream submits
  // as it goes, so a later film's making would give up an earlier one, as the films of one sheet can overrun the budget.
  const kept = (film: StampSheetFilmKept) => {
    films.push(film);
    releases.push(holdStampSheetFilms(owner, [film]));
  };
  const filmEnds = entries.map(({ wash }, k) => k === entries.length - 1 || washes[entries[k + 1].wash].film !== washes[wash].film);
  // A film painted by no entry is kept empty, as a run keeps it.
  const keepUnpainted = (until: number, encoder: GPUCommandEncoder) => {
    while (films.length < until) kept(keepStampSheetFilm(owner, encoder, filmKey, films.length, gpu.stage, { texture: targets.working.texture, box: null }));
  };
  const submit = (encoder: GPUCommandEncoder) => {
    arena.flush();
    device.queue.submit([encoder.finish()]);
    arena.reset();
  };
  let waited: (() => void) | undefined;
  const streamed = trace.within('dry stream', () => owner.checked('painting a dry stream', () => {
    const encoded = costs?.timing('encode');
    let encoder = device.createCommandEncoder(), carried = 0;
    for (const [k, entry] of entries.entries()) {
      const { wash: w, deposit } = entry, { film } = washes[w], loaded = bank.get(deposit)!;
      if (films.length < film) keepUnpainted(film, encoder);
      if (k === 0 || filmEnds[k - 1]) for (const view of targets.working.layers) clearStampTarget(encoder, view);
      let begun: StampSheetBegun | null = null;
      if (first[w] === k) {
        const starts = stampSheetWashStart(clock, state, washes[w], false, null);
        if (starts.kind !== 'starts') throw new Error(`stamp sheet: dry wash ${washes[w].name} can't start (${starts.kind})`);
        begun = { start: { tau: starts.at.tau, scene: stampSheetSceneOf(clock, state, null, starts.at) }, closes: false };
        clips.start(encoder, w);
      }
      const from = begun?.start ?? { tau: state.tau, scene: state.scene };
      const tau0 = stampSheetEntryFrom(clock, state, entry, { tau: from.tau, exact: from.scene }, null);
      const landing: StampSheetLandingDecided = { tau0: tau0.tau, tau: tau0.tau, scene: stampSheetSceneOf(clock, state, null, tau0), warnings: [], closes: false };
      state = stampSheetDecided(state, landing);
      const box = drawing.drawDeposit(encoder, deposit, loaded, { paintAt: 0, tooth: gpu.tooth, bounds: gpu.boundsOf(deposit, false), trace: null, wet: null });
      state = stampSheetDrawn(stampSheetPainted(state, film, box), w, loaded.box);
      if (last[w] === k) clips.end(encoder, w);
      decisions.push(stampSheetDecisionOf(begun, landing, null));
      if (filmEnds[k]) kept(keepStampSheetFilm(owner, encoder, filmKey, film, gpu.stage, { texture: targets.working.texture, box: state.painted[film] }));
      if (++carried >= STAMP_DRY_STREAM_DEPOSITS_A_SUBMIT) {
        submit(encoder);
        encoder = device.createCommandEncoder();
        carried = 0;
      }
    }
    keepUnpainted(program.films.length, encoder);
    submit(encoder);
    encoded?.();
    waited = costs?.timing('check wait');
    return { films, decisions };
  }).finally(() => waited?.()), { kind: 'sheet-phase' });
  return streamed.finally(() => releases.splice(0).forEach((release) => release()));
}
