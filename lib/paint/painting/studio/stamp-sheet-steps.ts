// stamp-sheet-steps.ts: a sheet solve's GPU work a step at a time, and the probes its schedule reads.
// A step is encoded into its own commands, held back (the owner's holdQueueWork) and submitted with the steps beside
// it, uniforms flushed first; no encoder is held across an await. Those steps share one check left open across them
// (openCheck), not one each, a round trip apiece. Checks settle before a readback is believed or state kept (`settle`).
//
// The field keeps times after a base, which the solve's state holds: a step reads a time through its
// time base, which moves the base up in that step, before anything reads it, once the time runs far past it.

import type { GpuOpenCheck } from '#lib/platform/gpu/studio/gpu-device-owner.ts';
import { gpuStepTimer } from '#lib/platform/gpu/studio/gpu-step-timer.ts';
import type { TraceNesting } from '#lib/platform/trace/models/trace-recorder.ts';
import { TRACE_GPU_BUSY_BY_PASS } from '#lib/platform/trace/models/trace-summary.ts';
import type { StampPixelBox } from '../models/stamp-blur-region.ts';
import type { StampPaintCostTally } from '../models/stamp-paint-costs.ts';
import { STAMP_DAMP_HISTOGRAM_WORDS, stampDampHistogram, type StampDampHistogram } from '../models/stamp-damp-histogram.ts';
import { STAMP_SHEET_TOTALS, stampSheetFailureMap, stampSheetTotals, type StampSheetFailureMap, type StampSheetTotals } from '../models/stamp-sheet-schedule.ts';
import type { StampSheetWetness } from '../models/stamp-sheet-program.ts';
import type { StampDrying } from '../models/stamp-wetness.ts';
import type { StampPaintDevice } from './stamp-paint-gpu.ts';
import type { StampPaintGpuOwner } from './stamp-paint-gpu-owner.ts';
import type { StampSheetSolveGpu } from './stamp-sheet-load.ts';
import { stampSheetFailureGrid, type StampSheetCore } from './stamp-sheet-reductions.ts';

/** Set reads a solve defers at most before it must read them: heron's main sheet asks 41. */
const STAMP_SHEET_DEFERRED_SETS = 256;

/** Step checks a solve lets run behind it before waiting for the oldest: enough to keep the GPU fed, few enough to yield to the page. */
const STAMP_SHEET_CHECKS_IN_FLIGHT = 32;

/**
 * Steps a submit carries at most. Each submit costs a trip through the GPU process; the oil look's 20k landings, a
 * submit each, spent a quarter of their solve on those.
 */
const STAMP_SHEET_STEPS_A_SUBMIT = 32;

/** A storage buffer the reductions write, and the buffer it's read back through. */
type StampSheetWords = { count: number; storage: GPUBuffer; read: GPUBuffer };

/** Work a probe encodes before its reduction: the core's touch, the open-paint mask. */
export type StampSheetPrepare = (encoder: GPUCommandEncoder) => void;

/**
 * The field's time base as a solve's state holds it: `base()`, now; `after(encoder, tau)`, `tau` after the base as the
 * GPU holds it, the base moved first in `encoder` (stampSheetRebased) when `tau` is far past it.
 */
export type StampSheetTimeBase = { base: () => number; after: (encoder: GPUCommandEncoder, tau: number) => number };

/**
 * A solve's steps on `owner` through `device` (its scope's), over `gpu`, the paper drying as `drying` says and its
 * times read through `timeBase`; readbacks counted into `costs`, and each traced under what `trace` has open.
 */
export function createStampSheetSteps(owner: StampPaintGpuOwner, device: StampPaintDevice, gpu: StampSheetSolveGpu, drying: StampDrying, timeBase: StampSheetTimeBase, costs: StampPaintCostTally | null, trace: TraceNesting) {
  const { after } = timeBase;
  const words = (count: number): StampSheetWords => ({
    count,
    storage: device.createBuffer({ size: count * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }),
    read: device.createBuffer({ size: count * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
  });
  const whole = stampSheetFailureGrid({ x: 0, y: 0, w: gpu.stage.width, h: gpu.stage.height });
  const buffers = {
    totals: words(STAMP_SHEET_TOTALS.words), histogram: words(STAMP_DAMP_HISTOGRAM_WORDS), cells: words(whole.columns * whole.rows), deferred: words(STAMP_SHEET_DEFERRED_SETS),
  };
  /** Slots of `buffers.deferred` written since it was last read. */
  let deferredSlots = 0;

  /** Checks of steps closed, oldest first, not yet waited for. */
  const checking: Promise<void>[] = [];
  const checked = (check: Promise<void>) => {
    // Seen by `settle`; caught here only so a failure waiting its turn isn't reported unhandled meanwhile.
    check.catch(() => {});
    checking.push(check);
  };
  /** Waits for the oldest checks past STAMP_SHEET_CHECKS_IN_FLIGHT: a step's, so only a step's waits are timed. */
  const throttle = async () => {
    if (checking.length <= STAMP_SHEET_CHECKS_IN_FLIGHT) return;
    const waited = costs?.timing('check wait');
    await Promise.all(checking.splice(0, checking.length - STAMP_SHEET_CHECKS_IN_FLIGHT));
    waited?.();
  };

  /** Steps encoded and not yet submitted, in order, each with what its timer does once it's submitted. */
  let held: { readonly commands: GPUCommandBuffer; readonly submitted: (() => void) | null }[] = [];
  /** The check open over the steps since the last submit at a step's end, and what they are, first and last. */
  let open: { readonly check: GpuOpenCheck; readonly first: string; last: string } | null = null;
  /**
   * Whether a step is encoding now: what reaches the queue mid-step submits the steps before it, but its uniforms are
   * in the arena and its check still open.
   */
  let encoding = false;
  /** Submits the steps held, and between steps closes their check; nothing when there's neither. */
  const submitHeld = () => {
    const submitting = held;
    held = [];
    owner.holdQueueWork(null);
    if (submitting.length) {
      const timed = costs?.timing('submit');
      gpu.arena.flush();
      device.queue.submit(submitting.map(({ commands }) => commands));
      timed?.();
      for (const { submitted } of submitting) submitted?.();
      costs?.count('submits');
    }
    // A step encoding now still has its uniforms in the arena and its check open.
    if (encoding) return;
    gpu.arena.reset();
    if (!open) return;
    const { check, first, last } = open;
    open = null;
    checked(check.close(first === last ? first : `the steps ${first} to ${last}`));
  };

  /** Submits the steps held, then waits for every check asked for so far, rejecting with the first that failed. */
  const settle = async () => {
    submitHeld();
    const waiting = checking.splice(0), waited = costs?.timing('check wait');
    await Promise.all(waiting);
    waited?.();
  };

  /**
   * Encodes `work` and holds it to submit with the steps beside it, named `what` in a GPU error and traced as `traced`
   * (`what` unless given: one without the entry's name, which its span already has), with its encode and GPU ms.
   * Resolves what it returns once encoded; submitted once STAMP_SHEET_STEPS_A_SUBMIT are held or else reaches the queue.
   */
  const step = <T,>(what: string, work: (encoder: GPUCommandEncoder) => T, traced = what): Promise<T> => trace.within(traced, async () => {
    costs?.count('steps encoded');
    if (open) open.last = what;
    else {
      const check = owner.openCheck();
      // An asynchronous check runs, which a check left open would interleave with: this step is checked alone.
      if (!check) {
        let result!: T, encoded = false;
        const alone = owner.checked(what, () => {
          result = encode(work);
          encoded = true;
          submitHeld();
        });
        checked(alone);
        // Encoding threw: the check rejects with it, and the step must too rather than resolve nothing.
        if (!encoded) await alone;
        await throttle();
        return result;
      }
      open = { check, first: what, last: what };
    }
    const result = encode(work);
    await throttle();
    return result;
  }, { kind: 'sheet-step' });

  const encode = <T,>(work: (encoder: GPUCommandEncoder) => T): T => {
    const span = trace.current(), encoded = span?.time('encode'), timer = span && gpuStepTimer(owner.webgpu);
    const encoder = device.createCommandEncoder();
    encoding = true;
    try {
      const { result, submitted } = timer
        ? timer.bracket(encoder, work, (time) => span.note(time ? {
          gpu: { value: time.ms, unit: 'ms' }, 'gpu busy': { value: time.busyMs, unit: 'ms' }, 'gpu passes': { value: time.passes, unit: 'passes' },
          ...Object.fromEntries([...time.busyByLabel].map(([label, ms]) => [`${TRACE_GPU_BUSY_BY_PASS}${label}`, { value: ms, unit: 'ms' }])),
          ...(time.untimed && { 'gpu passes untimed': { value: time.untimed, unit: 'passes' } }),
        } : { gpu: 'untimed' }))
        : { result: work(encoder), submitted: null };
      held.push({ commands: encoder.finish(), submitted });
      return result;
    } finally {
      encoding = false;
      encoded?.();
      owner.holdQueueWork(submitHeld);
      if (held.length >= STAMP_SHEET_STEPS_A_SUBMIT) submitHeld();
    }
  };

  /** `buffer`'s words once `work` has written them, from clear unless `cleared` is false. */
  const readback = (what: string, buffer: StampSheetWords, work: (encoder: GPUCommandEncoder) => void, cleared = true): Promise<Uint32Array> => trace.within(what, async () => {
    await step(what, (encoder) => {
      if (cleared) encoder.clearBuffer(buffer.storage);
      work(encoder);
      encoder.copyBufferToBuffer(buffer.storage, 0, buffer.read, 0, buffer.count * 4);
    }, 'reduction');
    const waited = costs?.timing('readback wait');
    await buffer.read.mapAsync(GPUMapMode.READ);
    waited?.();
    // Believed only once every step before it is known sound: a broken one would have it read garbage.
    await settle();
    const read = new Uint32Array(buffer.read.getMappedRange().slice(0));
    buffer.read.unmap();
    costs?.count('readbacks');
    costs?.count('readback bytes', buffer.count * 4);
    return read;
  }, { kind: 'sheet-readback' });

  return {
    step,
    settle,
    /** `core`'s totals at `tau`, `prepare` encoded first; able to bloom by water `bloom` (null for no bloom sum). */
    async totalsAt(core: StampSheetCore, tau: number, prepare: StampSheetPrepare | null, bloom: number | null): Promise<StampSheetTotals> {
      const read = await readback(`reading a core at ${tau} s`, buffers.totals, (encoder) => {
        const probe = { core, tau: after(encoder, tau), drying };
        prepare?.(encoder);
        gpu.reductions.totals(encoder, buffers.totals.storage, probe, bloom);
      });
      return stampSheetTotals(read, timeBase.base());
    },
    /** A damp histogram of `core` from `tau0`, bins `width` steps wide from step `start`. */
    async histogramAt(core: StampSheetCore, tau0: number, start: number, width: number): Promise<StampDampHistogram> {
      const read = await readback(`binning a core from ${tau0} s`, buffers.histogram, (encoder) => {
        gpu.reductions.histogram(encoder, buffers.histogram.storage, { core, tau: after(encoder, tau0), drying }, start, width);
      });
      return stampDampHistogram(read, start, width);
    },
    /** Where `on` fails over `core` at `tau`: its failing cells as boxes, document px. */
    async failureAt(core: StampSheetCore, tau: number, on: StampSheetWetness): Promise<StampSheetFailureMap> {
      const read = await readback(`mapping where a core fails at ${tau} s`, buffers.cells, (encoder) => {
        gpu.reductions.failure(encoder, buffers.cells.storage, { core, tau: after(encoder, tau), drying }, on);
      });
      const { columns, rows } = stampSheetFailureGrid(core.box);
      const { margin, frame } = gpu.stage;
      return stampSheetFailureMap(read, columns, rows, { x: core.box.x - margin, y: core.box.y - margin }, frame);
    },
    /** The latest anything wetted in `boxes` sets, model s; null where nothing is. */
    async latestSetOver(boxes: readonly StampPixelBox[]): Promise<number | null> {
      if (!boxes.length) return null;
      const read = await readback('reading when boxes set', buffers.totals, (encoder) => {
        for (const box of boxes) gpu.reductions.boxLatest(encoder, buffers.totals.storage, box, drying);
      });
      return stampSheetTotals(read, timeBase.base()).boxLatestSet;
    },
    /** Whether a set read can be deferred: a slot is free. */
    deferring: () => deferredSlots < STAMP_SHEET_DEFERRED_SETS,
    /** latestSetOver's word for `boxes`, left in a slot of its own to read with the others (`readDeferred`): the slot. */
    deferLatestSetOver(boxes: readonly StampPixelBox[]): Promise<number> {
      const slot = deferredSlots++;
      return step('deferring when boxes set', (encoder) => {
        encoder.clearBuffer(buffers.totals.storage);
        for (const box of boxes) gpu.reductions.boxLatest(encoder, buffers.totals.storage, box, drying);
        encoder.copyBufferToBuffer(buffers.totals.storage, STAMP_SHEET_TOTALS.boxLatestSet * 4, buffers.deferred.storage, slot * 4, 4);
        return slot;
      }, 'reduction');
    },
    /** The words of every set read deferred since the last call, by slot; one readback for all. */
    async readDeferred(): Promise<Uint32Array> {
      const count = deferredSlots;
      deferredSlots = 0;
      if (!count) return new Uint32Array(0);
      const read = await readback(`reading ${count} deferred set reads`, buffers.deferred, () => {}, false);
      return read.subarray(0, count);
    },
  };
}

export type StampSheetSteps = ReturnType<typeof createStampSheetSteps>;
