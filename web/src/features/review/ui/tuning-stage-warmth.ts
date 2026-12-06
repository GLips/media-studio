import type { PicturePreviewLayer } from '#lib/picture/frame/studio/picture-preview-cache.ts';
import { rehearsalBytes } from '#lib/picture/frame/studio/picture-preview-budget.ts';
import type { ResolvedTuning, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { clampTuningFrame } from './tuning-loop.ts';

type Slot = { side: 'A' | 'B'; offset: number; values?: TuningValues; resolved: Pick<ResolvedTuning<unknown>, 'frames' | 'fps' | 'pictureInputs' | 'values'> };
type Pair = { take: Slot; peer?: Slot };

/** The source frames actually submitted on this viewer's devices. A change to a key invalidates only its reach. */
export function stageWarmth(scope: string) {
  const seen = new Map<string, Map<string, PicturePreviewLayer>>();
  const candidates = new WeakMap<Slot['resolved'], string>();
  function inputs(slot: Slot, frame: number) {
    const fingerprint = slot.resolved.pictureInputs?.(frame);
    if (fingerprint !== undefined) return fingerprint;
    let candidate = candidates.get(slot.resolved);
    if (!candidate) {
      candidate = JSON.stringify(slot.resolved.values ?? slot.values) ?? crypto.randomUUID();
      candidates.set(slot.resolved, candidate);
    }
    return candidate;
  }
  const key = (slot: Slot, frame: number) => JSON.stringify([scope, slot.side, frame, inputs(slot, frame)]);
  const layers = (slot: Slot, master: number, fps: number) => {
    const frame = clampTuningFrame((master / fps + slot.offset) * slot.resolved.fps, slot.resolved.frames);
    return seen.get(key(slot, frame));
  };
  function at(pair: Pair, frame: number, fps: number) {
    const drawn = [layers(pair.take, frame, fps)];
    if (pair.peer) drawn.push(layers(pair.peer, frame, fps));
    return drawn;
  }
  const entries = (pair: Pair, frame: number, fps: number) =>
    at(pair, frame, fps).flatMap(parts => Array.from(parts?.values() ?? []));
  return {
    inputs, entries,
    note(slot: Slot, frame: number, id: string, entry: PicturePreviewLayer) {
      const k = key(slot, frame), parts = seen.get(k) ?? new Map<string, PicturePreviewLayer>();
      parts.set(id, entry);
      seen.delete(k);
      seen.set(k, parts);
      if (seen.size > 2048) seen.delete(seen.keys().next().value!);
    },
    forgetLayer(this: void, id: string) {
      // A frame with one released sublayer is no longer prepared, even if another sublayer survives.
      for (const [frameKey, parts] of seen) if (parts.has(id)) seen.delete(frameKey);
    },
    canPrepare(pair: Pair, from: number, end: number, fps: number) {
      let peak = 0;
      for (let f = from; f <= end; f++) {
        const bytes = entries(pair, f, fps).reduce((n, layer) => n + layer.bytes, 0);
        peak = Math.max(peak, bytes);
      }
      return peak > 0 && peak * (end - from + 1) <= rehearsalBytes;
    },
    ready(pair: Pair, master: number, fps: number) {
      return at(pair, master, fps).every(parts => parts && [...parts.values()].every(part => part.resident()));
    },
  };
}

const nextPaint = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

/** Submit only the missing exposures while paused. Wait for completion here, leaving ordinary playback unfenced. */
export async function warmStagePassage(warmth: ReturnType<typeof stageWarmth>, pair: Pair, from: number, end: number, fps: number,
  host: { resume: number; seek: (frame: number) => void; settled: (frame: number) => boolean; progress?: (fraction: number) => void; signal: AbortSignal }) {
  const needed = new Set<PicturePreviewLayer>();
  async function seek(frame: number) {
    host.seek(frame);
    do {
      // oxlint-disable-next-line no-await-in-loop -- the frame must commit before its sublayers can be inspected
      await nextPaint();
      host.signal.throwIfAborted();
    } while (!host.settled(frame));
  }
  for (let frame = from; frame <= end; frame++) {
    host.signal.throwIfAborted();
    host.progress?.((frame - from) / (end - from + 1));
    const ready = warmth.ready(pair, frame, fps);
    // oxlint-disable-next-line no-await-in-loop -- one exposure at a time keeps the device queue bounded
    if (!ready) await seek(frame);
    const layers = warmth.entries(pair, frame, fps);
    layers.forEach(layer => needed.add(layer));
    // oxlint-disable-next-line no-await-in-loop -- finish the submitted exposure before moving to another scene
    if (!ready) await Promise.all(layers.map(layer => layer.settle()));
  }
  await seek(host.resume);
  // Visiting the last scene, or parking back in the first, can unmount surfaces prepared earlier in this loop.
  return needed.size > 0 && [...needed].every(layer => layer.resident());
}
