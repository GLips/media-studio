import { createThreeStageGpu, type ThreeStageGpu } from './three-stage-gpu.ts';

type Surface = { key?: string; canvas: HTMLCanvasElement; gpu: Promise<ThreeStageGpu> };
const resting = new Set<Surface>();
const timers = new Map<Surface, ReturnType<typeof setTimeout>>();

function discard(surface: Surface) {
  resting.delete(surface);
  clearTimeout(timers.get(surface));
  timers.delete(surface);
  void surface.gpu.then(gpu => gpu.dispose(), () => {});
}

/** Live stages reuse device, targets and canvas. A named stage also owns its geometry and image identities across remounts. */
export function acquireThreeSurface(host: HTMLDivElement, options: Parameters<typeof createThreeStageGpu>[1], key?: string, keepParts = false) {
  const known = key && [...resting].find(surface => surface.key === key);
  const canvas = known ? known.canvas : document.createElement('canvas');
  const surface = known || { key, canvas, gpu: createThreeStageGpu(canvas, options) };
  resting.delete(surface);
  clearTimeout(timers.get(surface));
  timers.delete(surface);
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  host.replaceChildren(canvas);
  return {
    gpu: surface.gpu,
    release() {
      canvas.remove();
      if (!key) { discard(surface); return; }
      // Anonymous stages can share infrastructure but their author keys belong only to the current draw.
      if (!keepParts) void surface.gpu.then(gpu => { gpu.cache.clear(); return gpu.parts.dispose(); }, () => {});
      resting.add(surface);
      // Bound idle devices as well as the textures in their shared frame budget.
      while (resting.size > 4) discard(resting.values().next().value!);
      timers.set(surface, setTimeout(() => discard(surface), 30_000));
      void surface.gpu.catch(() => discard(surface));
    },
  };
}
