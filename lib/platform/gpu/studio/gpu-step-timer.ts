// gpu-step-timer.ts: what the GPU took for one command encoder's work, by timestamps on its own passes, first start to
// last end. Bracketing passes wouldn't do: touching nothing the work does, Metal runs them out of order with it. Only
// where the adapter offers `timestamp-query` (gpu-device-owner.ts); Chrome rounds them to 100 µs.
//
// Read back without waiting, once the submit is done, after the step has gone on. A step takes blocks of query pairs
// as its passes need them from a pool grown to a bound (Metal refuses query sets past some count); passes past it go
// untimed.

/** The passes a block of query pairs times, with its own resolve and read buffers. */
const GPU_STEP_TIMER_PASSES = 256;
/** Blocks carved from one query set: 4096 queries, the most WebGPU allows a set. */
const GPU_STEP_TIMER_SET_BLOCKS = 8;
/** The most query sets made: Metal fails to allocate counter sample buffers past some count, and this many held. */
const GPU_STEP_TIMER_SETS = 32;
/** A block's bytes as resolved: two 8-byte timestamps a pass, a multiple of resolveQuerySet's 256-byte alignment. */
const BLOCK_BYTES = GPU_STEP_TIMER_PASSES * 16;

/**
 * What the GPU took for a step: `ms` from its first pass's start to its last's end, and `busyMs` its passes' own
 * times summed (more than `ms` where they overlapped), and that by its passes' labels (GPU_STEP_UNLABELLED for none);
 * `passes` timed, `untimed` past the pool's. Null when it went untimed: no pass timed, or the read failed.
 */
export type GpuStepTime = {
  readonly ms: number; readonly busyMs: number; readonly busyByLabel: ReadonlyMap<string, number>; readonly passes: number; readonly untimed: number;
} | null;

/** What a pass begun without a label is counted under. */
export const GPU_STEP_UNLABELLED = 'unlabelled';

/** Times the work steps encode. */
export type GpuStepTimer = {
  /**
   * `encoder` as `encode` is given it, each pass it begins timed; `submitted`, called once `encoder` is submitted,
   * reads the times back and tells `timed`.
   */
  readonly bracket: <T>(encoder: GPUCommandEncoder, encode: (timed: GPUCommandEncoder) => T, timed: (time: GpuStepTime) => void) => { readonly result: T; readonly submitted: () => void };
};

const timers = new WeakMap<GPUDevice, GpuStepTimer | null>();

/** `device`'s step timer, made the first time it's asked for; null for a device without timestamp queries. */
export function gpuStepTimer(device: GPUDevice): GpuStepTimer | null {
  if (!timers.has(device)) timers.set(device, device.features.has('timestamp-query') ? createGpuStepTimer(device) : null);
  return timers.get(device)!;
}

/** The time `stamps` (begin, end per pass) give the passes labelled `labels`; null where none wrote. */
function gpuStepTimeOf(stamps: BigUint64Array, labels: readonly string[], untimed: number): GpuStepTime {
  let first: bigint | null = null, last: bigint | null = null, busy = 0n;
  const byLabel = new Map<string, number>();
  for (const [p, label] of labels.entries()) {
    const begun = stamps[2 * p], ended = stamps[2 * p + 1];
    // A GPU's timestamps may run backwards across a power state change: such a pass is left out, not counted negative.
    if (ended < begun || begun === 0n) continue;
    busy += ended - begun;
    byLabel.set(label, (byLabel.get(label) ?? 0) + Number(ended - begun) / 1e6);
    if (first === null || begun < first) first = begun;
    if (last === null || ended > last) last = ended;
  }
  return first === null || last === null ? null : { ms: Number(last - first) / 1e6, busyMs: Number(busy) / 1e6, busyByLabel: byLabel, passes: labels.length, untimed };
}

/** A block of query pairs: its query set and first query there, the buffer it resolves into and the one that's read. */
type GpuStepTimerBlock = { readonly querySet: GPUQuerySet; readonly first: number; readonly resolved: GPUBuffer; readonly read: GPUBuffer };

function createGpuStepTimer(device: GPUDevice): GpuStepTimer {
  // Blocks back from their reads; a set's worth made when none is free, to the bound. A device lost takes the blocks
  // in flight with it.
  const free: GpuStepTimerBlock[] = [];
  let sets = 0;
  const take = (): GpuStepTimerBlock | null => {
    if (!free.length && sets < GPU_STEP_TIMER_SETS) {
      sets++;
      const querySet = device.createQuerySet({ type: 'timestamp', count: 2 * GPU_STEP_TIMER_PASSES * GPU_STEP_TIMER_SET_BLOCKS });
      for (let b = 0; b < GPU_STEP_TIMER_SET_BLOCKS; b++) {
        free.push({
          querySet, first: 2 * GPU_STEP_TIMER_PASSES * b,
          resolved: device.createBuffer({ size: BLOCK_BYTES, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
          read: device.createBuffer({ size: BLOCK_BYTES, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
        });
      }
    }
    return free.pop() ?? null;
  };
  return {
    bracket: (encoder, encode, timed) => {
      const blocks: GpuStepTimerBlock[] = [], labels: string[] = [];
      let passes = 0, untimed = 0;
      /** The next pair for a pass labelled `label`, from a new block once the last's are spent; none once the pool is. */
      const writes = (label: string | undefined) => {
        const index = passes % GPU_STEP_TIMER_PASSES, block = index ? blocks.at(-1)! : take();
        if (!block) {
          untimed++;
          return {};
        }
        if (!index) blocks.push(block);
        passes++;
        labels.push(label ?? GPU_STEP_UNLABELLED);
        return { timestampWrites: { querySet: block.querySet, beginningOfPassWriteIndex: block.first + 2 * index, endOfPassWriteIndex: block.first + 2 * index + 1 } };
      };
      // Bound to the encoder: WebGPU's methods refuse any other `this`. The work sees this one encoder throughout, so
      // what it keys by its encoder (a cache entry's frame) is alike.
      const traced = new Proxy(encoder, {
        get: (target, key: keyof GPUCommandEncoder) => {
          if (key === 'beginRenderPass') return (descriptor: GPURenderPassDescriptor) => target.beginRenderPass({ ...descriptor, ...writes(descriptor.label) });
          if (key === 'beginComputePass') return (descriptor: GPUComputePassDescriptor = {}) => target.beginComputePass({ ...descriptor, ...writes(descriptor.label) });
          const value = target[key];
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const result = encode(traced);
      /** Passes block `b` timed. */
      const inBlock = (b: number) => Math.min(GPU_STEP_TIMER_PASSES, passes - b * GPU_STEP_TIMER_PASSES);
      blocks.forEach(({ querySet, first, resolved, read }, b) => {
        encoder.resolveQuerySet(querySet, first, 2 * inBlock(b), resolved, 0);
        encoder.copyBufferToBuffer(resolved, 0, read, 0, 16 * inBlock(b));
      });
      return {
        result,
        submitted: () => {
          if (!passes) {
            timed(null);
            return;
          }
          Promise.all(blocks.map(({ read }, b) => read.mapAsync(GPUMapMode.READ, 0, 16 * inBlock(b)))).then(() => {
            const stamps = new BigUint64Array(2 * passes);
            blocks.forEach(({ read }, b) => {
              stamps.set(new BigUint64Array(read.getMappedRange(0, 16 * inBlock(b)).slice(0)), 2 * b * GPU_STEP_TIMER_PASSES);
              read.unmap();
            });
            free.push(...blocks);
            timed(gpuStepTimeOf(stamps, labels, untimed));
            return undefined;
          }, () => {
            // A device lost or destroyed: the blocks go with it.
            timed(null);
          });
        },
      };
    },
  };
}
