import { createPictureFrameCache } from '#lib/picture/frame/studio/picture-frame-cache.ts';
import { rehearsalBytes } from '#lib/picture/frame/studio/picture-preview-budget.ts';
import type { PicturePreviewLayer } from '#lib/picture/frame/studio/picture-preview-cache.ts';
import type { ShotCanvasLaying } from '../models/shot-compile.ts';
import { createShotCanvasElements, type ShotCanvasElements } from './shot-canvas.ts';

/** Keep each painted canvas in its place among the shot's HTML, including a glaze's multiply layer. */
export function createShotPreview(elements: readonly ShotCanvasElements[], layings: readonly ShotCanvasLaying[],
  frame: { width: number; height: number }, scale: number, frames: number) {
  const sources = elements.map(createShotCanvasElements);
  const channels = elements.flatMap((target, i) => {
    target.filter.style.display = layings[i] === 'glaze' ? '' : 'none';
    const source = sources[i];
    return layings[i] === 'glaze' ? [[source.filter, target.filter], [source.colour, target.colour]] : [[source.colour, target.colour]];
  });
  // Fit this scene in the shared rehearsal budget where possible. Longer passages can use prepared clips.
  const fullBytes = frame.width * frame.height * channels.length * 4;
  const fit = Math.min(scale, Math.max(scale / 2, Math.sqrt(rehearsalBytes / (frames * fullBytes))));
  const width = Math.max(1, Math.floor(frame.width * fit)), height = Math.max(1, Math.floor(frame.height * fit));
  function sized(canvas: HTMLCanvasElement) {
    Object.assign(canvas, { width, height });
    const ctx = canvas.getContext('2d')!;
    ctx.globalCompositeOperation = 'copy';
    return ctx;
  }
  const visible = channels.map(([, canvas]) => sized(canvas));
  const bytes = width * height * 4 * visible.length;
  const cache = createPictureFrameCache(bytes, {
    allocate() {
      const layers = visible.map(() => sized(document.createElement('canvas')));
      return { layers, destroy() { for (const {canvas} of layers) canvas.width = 0; } };
    },
    capture({ layers }) { layers.forEach((ctx, i) => ctx.drawImage(visible[i].canvas, 0, 0)); },
    present({ layers }) { visible.forEach((ctx, i) => ctx.drawImage(layers[i].canvas, 0, 0)); },
  });
  return {
    sources, cache,
    // WebGPU canvas textures expire at presentation. Copy in the same task as the final submit.
    capture(key: string) {
      channels.forEach(([source], i) => visible[i].drawImage(source, 0, 0, width, height));
      cache.save(key);
    },
    layer(key: string, drawn: Promise<void>): PicturePreviewLayer {
      return { bytes, resident: () => cache.has(key), settle: () => drawn };
    },
  };
}
