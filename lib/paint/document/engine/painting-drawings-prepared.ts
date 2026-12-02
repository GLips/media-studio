// painting-drawings-prepared.ts: drawings prepared in Node for a page to paint: a source evaluated at the values a
// page asked for, each selection it asked for compiled, all packed (painting-drawing-transfer.ts). A render's workers
// prepare its pages' coming drawings this way while the GPU paints the current one. Node only.

import { compilePaintingSelectionUnkept } from '../models/painting-document-compile.ts';
import { packPaintingDrawing, paintingSelectionAskOptions, type PaintingDrawingAsk } from '../models/painting-drawing-transfer.ts';
import type { PropertySchema } from '../models/painting-properties.ts';
import { painting, type PaintingSourceModule } from '../models/painting-source.ts';
import { createPaintingWorkspaceBrushes } from './painting-workspace-brushes.ts';

/** A drawing prepared: its buffer, and how long evaluating, compiling and packing it took, in ms. */
export type PaintingDrawingPacked = { readonly buffer: ArrayBuffer; readonly evaluateMs: number; readonly compileMs: number; readonly packMs: number };

/** A preparer of drawings of `sources`, by source name (paintingSourceName), its brushes the workspace's. */
export function createPaintingDrawingPreparer(sources: ReadonlyMap<string, PaintingSourceModule<PropertySchema>>) {
  const brushes = createPaintingWorkspaceBrushes('preparing a render\'s drawings');
  return {
    async prepare({ source: name, values, selections }: PaintingDrawingAsk): Promise<PaintingDrawingPacked> {
      const source = sources.get(name);
      if (!source) throw new Error(`no painting source here is named ${name}`);
      const started = performance.now(), evaluation = painting(source, values), evaluated = performance.now();
      await brushes.read(evaluation);
      const read = performance.now();
      const compiled = selections.map((selection) => compilePaintingSelectionUnkept(evaluation, brushes.brushOf, paintingSelectionAskOptions(selection)));
      const compiledAt = performance.now();
      const buffer = packPaintingDrawing({ document: evaluation.document, tree: evaluation.tree, warnings: evaluation.warnings, compiled }, brushes.nameOf);
      return { buffer, evaluateMs: evaluated - started, compileMs: compiledAt - read, packMs: performance.now() - compiledAt };
    },
  };
}
