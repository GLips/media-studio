// Solve at the document's size. Only the samples the planner asks for cross from GPU to CPU.
import type { StampPaintGpuOwner } from '#lib/paint/painting/studio/stamp-paint-gpu-owner.ts';
import { readStampSheetsGrid } from '#lib/paint/painting/studio/stamp-sheet-composite.ts';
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
  const { solved, release } = await solvePaintingPrograms(owner, programs);
  const composite = { sheets: programs.map((program, i) => ({ program, films: solved[i].films, reveals: reveals[i], place: null })), steps };
  try {
    return await readStampSheetsGrid(owner, composite, grid);
  } finally {
    release();
  }
}
