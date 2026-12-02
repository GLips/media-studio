// Solve at the document's size. Only the samples the planner asks for cross from GPU to CPU.
import type { StampPaintCostTally } from '#lib/paint/painting/models/stamp-paint-costs.ts';
import { UNTRACED_NESTING } from '#lib/platform/trace/models/trace-recorder.ts';
import type { StampPaintGpuOwner } from '#lib/paint/painting/studio/stamp-paint-gpu-owner.ts';
import { readStampSheetsGrid } from '#lib/paint/painting/studio/stamp-sheet-composite.ts';
import type { PaintingCanvasReader } from '../models/painting-canvas.ts';
import type { PaintingBrushOf } from '../models/painting-deposit-compile.ts';
import { paintingCanvasPrefix, type PaintingCanvasPrefix } from '../models/painting-canvas-prefix.ts';
import { painting } from '../models/painting-source.ts';
import { solvePaintingPrograms } from './painting-sheets-solve.ts';

export function paintingCanvasReader(owner: StampPaintGpuOwner, brushOf: PaintingBrushOf, costs?: StampPaintCostTally): PaintingCanvasReader {
  const trace = costs?.trace() ?? UNTRACED_NESTING;
  return async ({ document, grid }) => {
    const prefix = await trace.within('prepare canvas prefix', async () => paintingCanvasPrefix(painting({ default: () => document }), brushOf, grid), { kind: 'solve-part' });
    return readPaintingCanvas(owner, prefix, costs);
  };
}

/** Read a prefix prepared locally or by Node at the same sample points. */
export async function readPaintingCanvas(owner: StampPaintGpuOwner, { grid, programs, reveals, steps }: PaintingCanvasPrefix, costs?: StampPaintCostTally) {
  const { solved, release } = await solvePaintingPrograms(owner, programs, { costs });
  const composite = { sheets: programs.map((program, i) => ({ program, films: solved[i].films, reveals: reveals[i], place: null })), steps };
  try {
    const trace = costs?.trace() ?? UNTRACED_NESTING;
    return await trace.within('sample canvas', () => readStampSheetsGrid(owner, composite, grid, costs), { kind: 'solve-part' });
  } finally {
    release();
  }
}
