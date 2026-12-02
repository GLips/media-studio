// A prefix at rest with its brushes and hand curves resolved, ready to sample on a device.
import type { StampSampleGrid } from '#lib/paint/painting/models/stamp-region.ts';
import type { PaintingBrushOf } from './painting-deposit-compile.ts';
import { compilePaintingSelectionUnkept } from './painting-document-compile.ts';
import { paintingRevealLinksOf } from './painting-reveal.ts';
import type { PaintingEvaluation } from './painting-source.ts';

export function paintingCanvasPrefix(evaluation: PaintingEvaluation, brushOf: PaintingBrushOf, grid: StampSampleGrid) {
  const compiled = compilePaintingSelectionUnkept(evaluation, brushOf, { canvasPrefix: true });
  return { grid, programs: compiled.sheets.map(sheet => sheet.program), reveals: paintingRevealLinksOf(compiled, new Map()), steps: compiled.steps };
}
export type PaintingCanvasPrefix = ReturnType<typeof paintingCanvasPrefix>;
