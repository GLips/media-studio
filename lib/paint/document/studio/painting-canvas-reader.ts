// Solve at the document's size. Only the samples the planner asks for cross from GPU to CPU.
import { linearToSrgb } from '#lib/paint/materials/models/paint-spectrum.ts';
import { stampRasterOf } from '#lib/paint/painting/models/stamp-raster.ts';
import { stampPointBox } from '#lib/paint/painting/models/stamp-stage.ts';
import type { StampPaintGpuOwner } from '#lib/paint/painting/studio/stamp-paint-gpu-owner.ts';
import { readStampSheetsPicture } from '#lib/paint/painting/studio/stamp-sheet-composite.ts';
import type { PaintingCanvasReader } from '../models/painting-canvas.ts';
import type { PaintingBrushOf } from '../models/painting-deposit-compile.ts';
import { paintingCanvasPrefix, type PaintingCanvasPrefix } from '../models/painting-canvas-prefix.ts';
import { painting } from '../models/painting-source.ts';
import { solvePaintingPrograms } from './painting-sheets-solve.ts';

export function paintingCanvasReader(owner: StampPaintGpuOwner, brushOf: PaintingBrushOf): PaintingCanvasReader {
  return ({ document, grid }) => readPaintingCanvas(owner, paintingCanvasPrefix(painting({ default: () => document }), brushOf, grid));
}

/** Read a prefix prepared locally or by Node at the same sample points. */
export async function readPaintingCanvas(owner: StampPaintGpuOwner, { grid, programs, reveals, steps }: PaintingCanvasPrefix) {
  const canvas = stampRasterOf(grid), { width: widthPx, height: heightPx } = programs[0];
  const { solved, release } = await solvePaintingPrograms(owner, programs);
  const composite = { sheets: programs.map((program, i) => ({ program, films: solved[i].films, reveals: reveals[i], place: null })), steps };
  try {
    const box = stampPointBox({ x: 0, y: 0, w: widthPx, h: heightPx });
    const { rgba } = await readStampSheetsPicture(owner, composite, box, 'clear', undefined, grid);
    for (let i = 0; i < canvas.cover.length; i++) {
      const x = grid.x0 + (i % grid.columns) * grid.cell, y = grid.y0 + Math.floor(i / grid.columns) * grid.cell;
      const alpha = rgba[4 * i + 3];
      if (x < 0 || y < 0 || x >= widthPx || y >= heightPx || alpha <= 0) continue;
      canvas.cover[i] = alpha;
      for (let c = 0; c < 3; c++) canvas.rgb[3 * i + c] = linearToSrgb(Math.min(1, rgba[4 * i + c] / alpha));
    }
    return canvas;
  } finally {
    release();
  }
}
