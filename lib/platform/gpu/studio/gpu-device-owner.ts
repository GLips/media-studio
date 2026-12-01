// gpu-device-owner.ts: the one owner of a WebGPU device the studio draws on, and of the one three.js renderer on it
// (studio-three-renderer.ts). Stamp painting builds its owner on this one (stamp-paint-gpu-owner.ts); three.js
// scenes and previs blockouts take one each.
//
// Warning: error scopes are one stack per device. A synchronous check pops within its task, so it nests inside
// anything open. An asynchronous one (three.js's loads) stays open across awaits, so they run one after another:
// two open at once would pop each other's scopes.

import { gpuDeviceLostText } from '../models/gpu-device-lost.ts';
import { createStudioThreeRenderer, type StudioThreeRenderer } from './studio-three-renderer.ts';

const GPU_ERROR_SCOPES = ['validation', 'out-of-memory', 'internal'] as const;

// SAFETY: a real WebGPU feature name, newer than TypeScript's DOM lib; an adapter without it is refused below.
const TIER2 = 'texture-formats-tier2' as GPUFeatureName;
/**
 * What every studio device has: half-float storage textures (stamp painting's), and 32-bit float targets that blend
 * and filter (an exposure sum, a guide image). One kind of device, so anything may draw on any owner.
 */
const STUDIO_GPU_FEATURES: readonly GPUFeatureName[] = [TIER2, 'float32-blendable', 'float32-filterable'];

/** A check open across awaits (GpuDeviceOwner's openCheck), closed once. */
export type GpuOpenCheck = { readonly close: (what: string) => Promise<void> };

export type GpuDeviceOwner = {
  /** The device itself. */
  webgpu: GPUDevice;
  /**
   * Runs `work`, which mustn't await, and resolves with what it returns once WebGPU has checked it, or rejects naming
   * `what` and the error. Its scopes are popped before any other work can push one, so checks never catch each
   * other's errors.
   */
  checked: <T>(what: string, work: () => T) => Promise<T>;
  /**
   * Runs `work`, which may await, once every asynchronous check asked for before it is done, and resolves or rejects
   * as `checked` does. Its errors are those of the work done meanwhile outside any synchronous check.
   */
  checkedAsync: <T>(what: string, work: () => Promise<T>) => Promise<T>;
  /**
   * Opens a check left open across awaits over work done in turn (a solve's steps), its opener holding the work back
   * (holdQueueWork) and closing it as the work is released: `close` resolves once WebGPU has checked it all, or rejects
   * naming `what`. Null while an asynchronous check runs, whose scopes it would interleave with.
   */
  openCheck: () => GpuOpenCheck | null;
  /**
   * Holds work back from the queue (a solve's steps), `release` submitting it; null lets go without releasing.
   * Released before a check opens and by anything else reaching the queue (stamp-paint-gpu-owner.ts), so the queue
   * sees work in the order it was made and each check's scopes are on top when popped. Holding another's releases it.
   */
  holdQueueWork: (release: (() => void) | null) => void;
  /** Releases the work held back now, if any. */
  releaseQueueWork: () => void;
  /** Throws if the device was lost (a lost device isn't an error a scope catches). */
  assertLive: () => void;
  /** Resolves with the device's loss as an error, for work to race; never for a device `dispose` destroyed. */
  whenLost: Promise<Error>;
  /**
   * How many checks (`checked`, `checkedAsync`) have settled, either way: work the device finished. It only grows, so
   * a watchdog reads a device that's stuck as this standing still.
   */
  checksSettled: () => number;
  /** The device's one three.js renderer, made the first time it's asked for. */
  three: () => Promise<StudioThreeRenderer>;
  /** Lets go of the three.js renderer and destroys the device; dispose what draws on it first. */
  dispose: () => void;
};

/**
 * What a draft's device has (picture-draft.ts): everything but stamp painting's storage formats, which SwiftShader,
 * the CPU's WebGPU, lacks. Nothing that paints draws on one.
 */
const DRAFT_GPU_FEATURES: readonly GPUFeatureName[] = STUDIO_GPU_FEATURES.filter((feature) => feature !== TIER2);

/**
 * A device with the studio's features, or a thrown error naming what the browser lacks. A `draft` device may be a
 * software adapter's and has DRAFT_GPU_FEATURES: a playblast's, drawing on the CPU. Bare, for a check that runs its own
 * passes (the stamp gate); everything else draws on an owner's.
 */
export async function requestStudioGpuDevice({ draft = false }: { draft?: boolean } = {}): Promise<GPUDevice> {
  if (!navigator.gpu) throw new Error('gpu: this browser has no WebGPU (navigator.gpu), which the studio draws with; it exists only in a secure context');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('gpu: this browser has no WebGPU adapter');
  if (adapter.info.isFallbackAdapter && !draft) throw new Error('gpu: this browser\'s WebGPU adapter is a software fallback, which only a draft (studio playblast) draws on, and nothing painted');
  const features = draft ? DRAFT_GPU_FEATURES : STUDIO_GPU_FEATURES;
  const missing = features.filter((feature) => !adapter.features.has(feature));
  if (missing.length) throw new Error(`gpu: this GPU lacks ${missing.join(', ')}`);
  // A painting's stamps sit in one buffer, bound whole as storage, which a large painting takes past WebGPU's
  // defaults (256 MiB a buffer, 128 MiB a binding); a guide render writes several float images at once.
  const { maxBufferSize, maxStorageBufferBindingSize, maxColorAttachmentBytesPerSample } = adapter.limits;
  // Timestamps where the adapter has them, for a trace's GPU times (gpu-step-timer.ts); a device without them draws alike.
  const timed: GPUFeatureName[] = adapter.features.has('timestamp-query') ? ['timestamp-query'] : [];
  return adapter.requestDevice({ requiredFeatures: [...features, ...timed], requiredLimits: { maxBufferSize, maxStorageBufferBindingSize, maxColorAttachmentBytesPerSample } });
}

/** An owner of a new device, a `draft`'s when asked (requestStudioGpuDevice). */
export async function createGpuDeviceOwner({ draft = false }: { draft?: boolean } = {}): Promise<GpuDeviceOwner> {
  const webgpu = await requestStudioGpuDevice({ draft });
  let lost: string | null = null, settled = 0;
  const whenLost = new Promise<Error>((resolve) => {
    void webgpu.lost.then(({ reason, message }) => {
      if (reason !== 'destroyed') {
        lost ??= message;
        resolve(new Error(gpuDeviceLostText(message)));
      }
      return undefined;
    });
  });

  let held: (() => void) | null = null;
  const releaseQueueWork = () => {
    const release = held;
    held = null;
    release?.();
  };

  const checked = async <T,>(what: string, work: () => T): Promise<T> => {
    releaseQueueWork();
    for (const scope of GPU_ERROR_SCOPES) webgpu.pushErrorScope(scope);
    let popped: Promise<(GPUError | null)[]>, result: T;
    try {
      result = work();
    } finally {
      // Popped together, before anything else can push, so no other work's errors land in them; a destroyed
      // device's resolve with no error.
      popped = Promise.all(GPU_ERROR_SCOPES.map(() => webgpu.popErrorScope()));
    }
    const error = (await popped.finally(() => settled++)).find(Boolean);
    if (error) throw new Error(`gpu: ${what} failed: ${error.message}`);
    return result;
  };

  // The asynchronous checks asked for so far, each settled before the next pushes, and whether one runs.
  let asyncChecks: Promise<unknown> = Promise.resolve(), asyncRunning = false;
  const checkedAsync = <T,>(what: string, work: () => Promise<T>): Promise<T> => {
    const run = asyncChecks.then(async () => {
      releaseQueueWork();
      asyncRunning = true;
      for (const scope of GPU_ERROR_SCOPES) webgpu.pushErrorScope(scope);
      // Every scope is popped before anything is thrown: one left pushed would swallow the next check's errors.
      const popped = () => Promise.all(GPU_ERROR_SCOPES.map(() => webgpu.popErrorScope()));
      let result: T;
      try {
        result = await work();
      } catch (error) {
        await popped();
        throw error;
      } finally {
        asyncRunning = false;
      }
      const error = (await popped()).find(Boolean);
      if (error) throw new Error(`gpu: ${what} failed: ${error.message}`);
      return result;
    });
    asyncChecks = run.catch(() => {}).finally(() => settled++);
    return run;
  };

  const openCheck = (): GpuOpenCheck | null => {
    if (asyncRunning) return null;
    releaseQueueWork();
    for (const scope of GPU_ERROR_SCOPES) webgpu.pushErrorScope(scope);
    return {
      close: async (what) => {
        const error = (await Promise.all(GPU_ERROR_SCOPES.map(() => webgpu.popErrorScope())).finally(() => settled++)).find(Boolean);
        if (error) throw new Error(`gpu: ${what} failed: ${error.message}`);
      },
    };
  };

  let three: Promise<StudioThreeRenderer> | null = null, made: StudioThreeRenderer | null = null, disposed = false;
  return {
    webgpu, checked, checkedAsync, openCheck, whenLost, releaseQueueWork,
    holdQueueWork: (release) => {
      // Null is its holder letting go as it releases: releasing again would re-enter it.
      if (release && held !== release) releaseQueueWork();
      held = release;
    },
    assertLive: () => {
      if (lost) throw new Error(gpuDeviceLostText(lost));
    },
    checksSettled: () => settled,
    three: () => (three ??= checkedAsync('making the three.js renderer', async () => {
      const renderer = await createStudioThreeRenderer(webgpu);
      // One finished after the owner went is let go of at once.
      if (disposed) renderer.dispose();
      else made = renderer;
      return renderer;
    })),
    dispose: () => {
      disposed = true;
      made?.dispose();
      webgpu.destroy();
    },
  };
}
