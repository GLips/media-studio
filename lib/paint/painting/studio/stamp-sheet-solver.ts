// stamp-sheet-solver.ts: a sheet program, posed, solved forward through a prefix: its first `through`
// entries, or those landing by a scene second `at`, run by stamp-sheet-run.ts (a whole dry sheet as one stream,
// stamp-sheet-dry-stream.ts). A finished prefix has its last drying closed, its films kept under its last key.
//
// Remembered by state key: each landed entry's decision, or the scene second of an entry past a prefix's
// `at`. Checkpoints (stamp-sheet-checkpoints.ts) are kept at wash starts spaced apart, the first posed entry, and
// where an unfinished prefix stops. A known prefix with kept films solves nothing; else a solve replays what it
// remembers from its latest checkpoint, reading entry reports, if asked, where a decision lacks one.

import { holdRenderPageOpen } from '#lib/platform/browser/studio/render-page-settle.ts';
import { UNTRACED_NESTING, type TraceNesting } from '#lib/platform/trace/models/trace-recorder.ts';
import { stampBrushedMasksUnder } from '../models/stamp-brushed-mask.ts';
import type { StampPaintCostTally } from '../models/stamp-paint-costs.ts';
import { StampSheetRefusal } from '../models/stamp-sheet-refusal.ts';
import type { StampSheetDecision, StampSheetSetDeferral } from '../models/stamp-sheet-schedule.ts';
import { stampSheetWashSpans, type StampSheetProgram } from '../models/stamp-sheet-program.ts';
import { stampSheetEntryKey, stampSheetHeadKey } from '../models/stamp-sheet-state-key.ts';
import { stampSheetSolvePlan } from '../models/stamp-sheet-wrap.ts';
import { stampDrying } from '../models/stamp-wetness.ts';
import { bindStampPaintBrushes } from './stamp-deposit-bank.ts';
import { stampSheetCompositorFor } from './stamp-paint-compositor-for.ts';
import type { StampPaintGpuOwner } from './stamp-paint-gpu-owner.ts';
import { solveStampSheetDryStream, stampDryFilmPrefix, stampSheetDryStream } from './stamp-sheet-dry-stream.ts';
import { stampSheetDiskCached, stampSheetDiskKeepMemos, stampSheetDiskMemos } from './stamp-sheet-disk.ts';
import { holdStampSheetFilms, keepStampSheetFilms, keptStampSheetFilms, type StampSheetFilmKept } from './stamp-sheet-films.ts';
import { loadStampSheetSolve } from './stamp-sheet-load.ts';
import { stampSheetRun, type StampSheetRun } from './stamp-sheet-run.ts';
import { withStampSolveLease } from './stamp-solve-lease.ts';

export type StampSheetSolveOptions = {
  /** How many entries are solved, from the first: all of them when left out. */
  through?: number;
  /** The scene second the prefix shows: the unclocked run and each clocked entry landing by it. */
  at?: number;
  /** Whether the painting ends after them, its last drying closed: when they're all of it or `at` is given, unless said. */
  finish?: boolean;
  /** Where the solve counts what it cost: the solve, its readbacks, decisions, films and checkpoints found or not, warnings. */
  costs?: StampPaintCostTally;
  /** Whether each decision carries its report (StampSheetEntryReport): when washes set and are damp, and blooms rewet. */
  entryReports?: boolean;
  /** Which set reads it defers, `sure` unless said: a missed one has it solved again from its last checkpoint, deferring none. */
  deferSets?: StampSheetSetDeferral;
};

/** A deferred set read found the paper had set: the run since its last confirmation is unsound. */
class StampSheetSetMissed extends Error {}

/** A solve: its last key (Kₖ after the entries solved), how many it solved and whether the painting ended there, the films it kept, each entry's decision. */
export type StampSheetSolved = { key: string; through: number; finished: boolean; films: readonly StampSheetFilmKept[]; decisions: readonly StampSheetDecision[] };

/** What's remembered of an entry by its key Kₖ₊₁: its decision once it has landed, else the scene second a prefix's `at` was found to stop it at. */
type StampSheetMemo = { decision: StampSheetDecision } | { past: number };

/** How many entries are remembered, the oldest forgotten first. */
const STAMP_SHEET_REMEMBERED = 65536;
const remembered = new Map<string, StampSheetMemo>();

/** Memos this page learned and hasn't given the disk yet (stamp-sheet-disk.ts), each with its rank there. */
const unsent: [string, number, StampSheetMemo][] = [];

/** What a memo knows, as the disk ranks it: an entry past a prefix, its decision, its decision with its report. */
function stampSheetMemoRank(memo: StampSheetMemo): number {
  if ('past' in memo) return 0;
  return memo.decision.report ? 2 : 1;
}

/** Remembers `memo` under `key`; one `learned` here, not read from the disk, is given to it after the solve. */
function rememberStampSheet(key: string, memo: StampSheetMemo, learned = true) {
  remembered.set(key, memo);
  // Forgotten an eighth at a time: deleting the oldest key alone each time rescans the Map's deleted slots to find it.
  if (remembered.size > STAMP_SHEET_REMEMBERED) {
    const oldest = remembered.keys();
    for (let n = remembered.size - (STAMP_SHEET_REMEMBERED * 7) / 8; n > 0; n--) remembered.delete(oldest.next().value!);
  }
  if (learned && stampSheetDiskCached()) unsent.push([key, stampSheetMemoRank(memo), memo]);
}

/** The scene second a memo's entry lands at, or was found past a prefix at. */
const stampSheetMemoScene = (memo: StampSheetMemo) => ('past' in memo ? memo.past : memo.decision.scene);

/** The decision remembered under `key`: null for none, or an entry only known to stop a prefix. */
const stampSheetKnownDecision = (key: string) => {
  const memo = remembered.get(key);
  return memo && 'decision' in memo ? memo.decision : null;
};

/**
 * `program` (posed: painting-pose.ts) solved on `owner`'s device as `options` say, once every solve asked for before
 * it has finished. Traced in its tally's trace as a span over its keys and loading; in detail, its entries and steps too.
 */
export function solveStampSheet(owner: StampPaintGpuOwner, program: StampSheetProgram, options: StampSheetSolveOptions = {}): Promise<StampSheetSolved> {
  return withStampSolveLease(owner, () => {
    // Asked for once the lease is held: a solve's spans nest as it runs, and only one runs on a device at a time.
    const trace = options.costs?.trace() ?? UNTRACED_NESTING;
    return trace.within(`sheet ${program.name}`, async () => {
      try {
        return await solveLeased(owner, program, options, trace);
      } catch (error) {
        if (!(error instanceof StampSheetSetMissed)) throw error;
        // Resumes from the last checkpoint confirmed, the decisions before it remembered. Its costs count both tries.
        options.costs?.count('set deferrals missed');
        return solveLeased(owner, program, { ...options, deferSets: 'none' }, trace);
      }
    }, { kind: 'sheet' });
  });
}

/** The bytes of checkpoints `owner`'s cache has made, ever: a solve's span reads the change. */
const stampCheckpointBytesMade = (owner: StampPaintGpuOwner) => owner.cache.producers().get('checkpoint')?.madeBytes ?? 0;

/** A part of a solve outside its entries, traced. */
const SOLVE_PHASE = { kind: 'sheet-phase' } as const;

/** K₀ (from `head`) to K_`through` for `entries`: each its digest and pose after the key before it. */
function stampSheetKeys(head: string, entries: StampSheetProgram['entries'], through: number): string[] {
  const keys = [stampSheetHeadKey(head)];
  for (let k = 0; k < through; k++) keys.push(stampSheetEntryKey(keys[k], entries[k]));
  return keys;
}

/**
 * What's remembered of a prefix of `limit` entries keyed `keys`, ending at scene second `at` (undefined for none):
 * the decisions known from its start, and where it stops when that's known (null while an entry must be decided, or
 * replayed for the report a solve asks for and it lacks).
 */
function stampSheetRemembered(keys: readonly string[], limit: number, at: number | undefined, entryReports: boolean) {
  const decisions: StampSheetDecision[] = [];
  for (let k = 0; k < limit; k++) {
    const memo = remembered.get(keys[k + 1]), scene = memo ? stampSheetMemoScene(memo) : null;
    if (at !== undefined && scene !== null && scene > at) return { decisions, stop: k };
    if (!memo || 'past' in memo || (entryReports && memo.decision.report === null)) return { decisions, stop: null };
    decisions.push(memo.decision);
  }
  return { decisions, stop: limit };
}

async function solveLeased(owner: StampPaintGpuOwner, planned: StampSheetProgram, { through, at, finish, costs, entryReports = false, deferSets = 'sure' }: StampSheetSolveOptions, trace: TraceNesting): Promise<StampSheetSolved> {
  const { entries } = planned, all = entries.length;
  if (through !== undefined && !(Number.isInteger(through) && through >= 0 && through <= all)) throw new Error(`stamp sheet: a solve goes through 0 to ${all} entries, not ${through}`);
  if (at !== undefined && !Number.isFinite(at)) throw new Error(`stamp sheet: a prefix ends at a finite scene second, not ${at}`);
  // An entry's scene time is never before its order time, by which the clocked run is sorted: none past one ordered after `at` lands by it.
  const limit = Math.min(through ?? all, at === undefined ? all : entries.filter(({ orderTime }) => orderTime === null || orderTime <= at).length);
  // A sheet that wraps is solved banded on a stage holding its halo, in K₀ (stamp-sheet-wrap.ts); its films are kept cropped to the frame.
  const finished = finish ?? (at !== undefined || (through ?? all) === all);
  const keyed = await trace.within('keys', async () => {
    const solvePlan = stampSheetSolvePlan(planned), sheetKeys = stampSheetKeys(solvePlan.head, entries, limit);
    const keyOfFilms = (k: number) => `${sheetKeys[k]}|${finished ? 'finished' : 'open'}`;
    const found = stampSheetRemembered(sheetKeys, limit, at, entryReports);
    return { plan: solvePlan, keys: sheetKeys, known: found, filmKey: keyOfFilms, kept: found.stop === null ? null : keptStampSheetFilms(owner, keyOfFilms(found.stop), planned.films.length) };
  }, SOLVE_PHASE);
  const { plan, keys, filmKey } = keyed;
  const span = trace.current();
  // A whole dry sheet is painted as one stream; any other runs entry by entry. A stream asks the disk nothing: it
  // keeps no films, and replaying a stream's decisions costs what painting it does.
  const chosen = stampSheetCompositorFor(planned);
  const streamed = !keyed.kept && limit === all && !entryReports && chosen.wet
    && stampSheetDryStream(planned, chosen.media);
  const fromDisk = !keyed.kept && !streamed && stampSheetDiskCached();
  const { known, kept } = fromDisk ? await trace.within('reading the disk', () => solvedOnDisk(owner, keyed, { limit, at, entryReports, films: planned.films.length }), SOLVE_PHASE) : keyed;
  const prefix = streamed ? stampDryFilmPrefix(owner, planned, keys, known.decisions.length) : null;
  const hits = kept?.length ?? prefix?.films.length ?? 0;
  costs?.count('film hits', hits);
  costs?.count('film misses', planned.films.length - hits);
  span?.add('known prefix', known.decisions.length, 'entries');
  if (kept) return { key: keys[known.stop!], through: known.stop!, finished, films: kept, decisions: known.decisions };

  if (prefix?.films.length === planned.films.length) {
    return { key: keys[all], through: all, finished, films: prefix.films, decisions: known.decisions };
  }
  const whole = plan.painted(), choice = stampSheetCompositorFor(whole);
  const program = prefix && prefix.pending.length < all ? { ...whole, entries: prefix.pending.map(i => whole.entries[i]) } : whole;
  if (!choice.wet) throw new Error('stamp sheet: a sheet solve paints in pigment, its films each in a medium');
  const posed = program.entries.map(({ deposit }) => deposit);
  const brushedMasks = stampBrushedMasksUnder([...posed.map(({ mask }) => mask), ...program.washes.map(({ prewet }) => prewet?.held)]);
  const releaseFilms = holdStampSheetFilms(owner, prefix?.films ?? []), scope = owner.scope();
  const regionHolds: ((loaded: boolean) => void)[] = [];
  let loaded = false;
  try {
    const brushes = await trace.within('binding brushes', () => bindStampPaintBrushes(owner, { deposits: posed, marks: brushedMasks.flatMap(({ marks }) => marks), paper: program.paper }), SOLVE_PHASE);
    const gpu = await trace.within('loading', () => owner.checked('loading a sheet solve', () => loadStampSheetSolve(owner, scope, {
      program, stage: plan.stage, compositor: choice.compositorOn(scope.device), media: choice.media, brushes, brushedMasks, filmTargets: streamed ? 'none' : 'each', regionHolds,
    })), SOLVE_PHASE);
    loaded = true;
    if (prefix) {
      const { films, decisions } = await solveStampSheetDryStream(owner, program, gpu, prefix, { trace, costs: costs ?? null });
      // Remembered as a run remembers them, a later solve finding these films by the prefix its decisions are known to;
      // never given to the disk, which a stream never asks.
      const joined = known.decisions.slice();
      for (const [k, decision] of decisions.entries()) {
        const i = prefix.pending[k];
        joined[i] = decision;
        rememberStampSheet(keys[i + 1], { decision }, false);
      }
      costs?.solved({ program: program.name, from: entries[prefix.pending[0]]?.name ?? 'no entry', entries: decisions.length });
      span?.add('entries reused', all - decisions.length, 'entries');
      span?.add('entries run', decisions.length, 'entries');
      return { key: keys[all], through: all, finished, films, decisions: joined };
    }
    // `never` dries nothing on the sheet, its unclocked run included.
    const drying = { ...stampDrying(program.water.wetting, program.paper), ...(program.clock.kind === 'never' && { rate: 0 }) };
    const run = stampSheetRun(owner, scope.device, { program, keys, gpu, drying, brushes, waterOf: choice.media.waterOf, costs: costs ?? null, trace: costs?.detailed() ? trace : UNTRACED_NESTING, entryReports, deferSets });
    const checkpointBytes = stampCheckpointBytesMade(owner), resumed = await resumeStampSheet(run, known.decisions);
    span?.add('resumed from', resumed.from, 'entries');
    if (known.decisions.length) costs?.count(resumed.from ? 'checkpoint hits' : 'checkpoint misses');
    const { stop, decisions } = await runStampSheet(program, run, { keys, limit, at, ...resumed });
    // Kept state is found again by key, so nothing is kept until every step before it is known sound.
    await run.steps.settle();
    if (stop < all && !run.kept(stop)) await run.steps.step('keeping where the prefix stops', (encoder) => run.keep(encoder, stop));
    const films = await run.steps.step('keeping the films', (encoder) => {
      if (finished) run.finish(encoder);
      gpu.targets.putBack(encoder);
      const painted = program.films.map((_, f) => ({ texture: gpu.targets.film(f).texture, box: run.state().painted[f] }));
      return keepStampSheetFilms(owner, encoder, filmKey(stop), gpu.stage, painted);
    });
    await run.steps.settle();
    // Not waited for: the memos cross to Node beside the solves and frames after, and the page's close waits instead.
    if (stampSheetDiskCached()) holdRenderPageOpen(stampSheetDiskKeepMemos(unsent.splice(0)));
    costs?.solved({ program: program.name, from: entries[resumed.from]?.name ?? 'no entry', entries: stop - resumed.from });
    span?.add('entries run', stop - resumed.from, 'entries');
    span?.add('checkpoint bytes', stampCheckpointBytesMade(owner) - checkpointBytes, 'bytes');
    return { key: keys[stop], through: stop, finished, films, decisions };
  } finally {
    // A solve that threw may hold steps back, their check open: submitted and closed before its scope goes.
    owner.releaseQueueWork();
    scope.destroy();
    for (const release of regionHolds) release(loaded);
    releaseFilms();
  }
}

/**
 * What `keyed` knows once the disk is asked: the memos its keys lack, then the films its known prefix ends with if the
 * device still keeps them (all or none). The disk keeps no films (render-paint-cache.ts): a known prefix is replayed.
 */
async function solvedOnDisk(owner: StampPaintGpuOwner, keyed: { keys: readonly string[]; known: ReturnType<typeof stampSheetRemembered>; filmKey: (k: number) => string }, { limit, at, entryReports, films }: {
  limit: number; at: number | undefined; entryReports: boolean; films: number;
}): Promise<{ known: ReturnType<typeof stampSheetRemembered>; kept: StampSheetFilmKept[] | null }> {
  const { keys } = keyed;
  let { known } = keyed;
  if (known.stop === null) {
    const memos = await stampSheetDiskMemos<StampSheetMemo>(keys.slice(1).filter((key) => !remembered.has(key)));
    for (const [key, memo] of memos) rememberStampSheet(key, memo, false);
    known = stampSheetRemembered(keys, limit, at, entryReports);
  }
  return { known, kept: known.stop === null ? null : keptStampSheetFilms(owner, keyed.filmKey(known.stop), films) };
}

/** Where `run` resumes: the latest checkpoint after one of the entries `known` decided, restored, and the decisions before it; else the start. */
async function resumeStampSheet(run: StampSheetRun, known: readonly StampSheetDecision[]) {
  const from = Array.from({ length: known.length }, (_, i) => known.length - i).find((k) => run.kept(k)) ?? 0;
  if (from) await run.steps.step('resuming from a checkpoint', (encoder) => run.restore(encoder, from));
  return { from, decisions: known.slice(0, from) };
}

/**
 * How far past the last checkpoint a wash's start must be, as a share of the entries before that one, to keep
 * another there. Each copies every film painted so far, a terabyte over a sheet of a thousand thin layers kept at
 * every wash. A resumed solve replays at most a quarter more than from the wash before it.
 */
const STAMP_SHEET_CHECKPOINT_SPACING = 0.25;

/**
 * Whether a solve keeps a checkpoint before entry `k`, its last kept before `last`: before a wash that starts there,
 * spaced by STAMP_SHEET_CHECKPOINT_SPACING, unless a later prefix must undo it (`undoable`) or a pose first moves
 * marks there (`posed`), where one is always kept.
 */
function stampSheetKeepsCheckpoint(k: number, last: number, { starts, undoable, posed, pastPose }: { starts: boolean; undoable: boolean; posed: boolean; pastPose: boolean }): boolean {
  if (k === 0) return false;
  // Past the first posed entry a key names the pose, which the next new pose changes, and the films kept at the end
  // serve the same pose again: such a checkpoint only crowds out the one before the pose.
  return posed || undoable || (!pastPose && starts && k - last >= STAMP_SHEET_CHECKPOINT_SPACING * last);
}

/**
 * `run`'s entries from `from` (`decisions` those before it) until `limit`, or one landing past `at`: where it
 * stopped and each landed entry's decision. A wash started past `at` is undone from the checkpoint before it.
 */
async function runStampSheet(program: StampSheetProgram, run: StampSheetRun, plan: {
  keys: readonly string[]; limit: number; at: number | undefined; from: number; decisions: readonly StampSheetDecision[];
}): Promise<{ stop: number; decisions: StampSheetDecision[] }> {
  const { entries } = program, { keys, limit, at } = plan, decisions = [...plan.decisions], { first } = stampSheetWashSpans(program);
  // Deferred set reads are confirmed once, where the run ends: a confirmation waits out the GPU as a read does, and
  // heron keeps a checkpoint at nearly every wash, so confirming at each saved nothing. Until then its memos are held,
  // and on a miss or a failure its checkpoints given up.
  const held: [string, StampSheetMemo][] = [], keptHere: number[] = [];
  const confirmed = async () => {
    if (!await run.setReadsHeld()) {
      for (const k of keptHere) run.forget(k);
      throw new StampSheetSetMissed();
    }
    for (const [key, memo] of held.splice(0)) rememberStampSheet(key, memo);
  };
  // A pose moved this entry's marks: a deposit carries its map back to rest only once posed (painting-pose.ts).
  const firstPosed = entries.findIndex(({ deposit }) => deposit.rest !== undefined);
  /** From entry `k`, the last checkpoint kept before `last`. */
  const from = async (k: number, last: number): Promise<number> => {
    if (k === limit) return k;
    const starts = first[entries[k].wash] === k, posed = k === firstPosed;
    // Only a clocked wash lands past `at`: the unclocked run has no scene second to be past it by.
    const undoable = at !== undefined && starts && k > 0 && entries[k].orderTime !== null;
    // The checkpoint a wash started past `at` is undone from is held in the step keeping it: another user of the
    // device making an entry while that step's checks are awaited could give it up otherwise.
    const releases: (() => void)[] = [];
    let kept = last;
    try {
      // Asked only where one can be: a checkpoint's key names the clips it keeps, read over every wash.
      const could = k > 0 && (starts || posed);
      if (could && run.kept(k)) kept = k;
      else if (could && stampSheetKeepsCheckpoint(k, last, { starts, undoable, posed, pastPose: firstPosed >= 0 && k > firstPosed })) {
        await run.steps.settle();
        await run.steps.step('keeping a checkpoint', (encoder) => {
          run.keep(encoder, k);
          if (undoable) releases.push(run.hold(k));
        });
        kept = k;
        keptHere.push(k);
      }
      if (undoable && !releases.length) releases.push(run.hold(k));
      const ran = await run.entry(k, stampSheetKnownDecision(keys[k + 1]), limit, at ?? null);
      if (!ran.lands) {
        if (!ran.known) held.push([keys[k + 1], { past: ran.scene }]);
        if (ran.started) await run.steps.step('undoing a wash past the prefix', (encoder) => (k ? run.restore(encoder, k) : run.restart(encoder)));
        return k;
      }
      if (!ran.known) held.push([keys[k + 1], { decision: ran.decision }]);
      decisions.push(ran.decision);
    } finally {
      for (const release of releases) release();
    }
    return from(k + 1, kept);
  };
  try {
    const stop = await from(plan.from, plan.from);
    await confirmed();
    return { stop, decisions };
  } catch (error) {
    // A refusal decided on paper a missed deferral left wet is no refusal: confirmed throws the miss instead.
    if (error instanceof StampSheetRefusal) await confirmed();
    else {
      // Submitted first, so no step held back still uses what's given up; its own failure is the error's.
      await run.steps.settle().catch(() => {});
      for (const k of keptHere) run.forget(k);
    }
    throw error;
  }
}
