// painting-drawing-transfer.ts: a drawing (a painting source at one set of values) evaluated and its selections
// compiled in one process and adopted by another: a render's Node side prepares the drawings its pages are about to
// paint, so a page's frame neither evaluates nor compiles. Brushes cross by name, each side resolving its own, since a
// page binds paint to its brush objects by identity. Warning: a brush as a medium unloads it (stampBrushIn) crosses as
// a copy, so a page binds it once a drawing, not once a render: ~0.05 s each for the oil card.

import type { StampBrush } from '#lib/paint/brush/models/stamp-brush.ts';
import type { RedrawToken } from '#lib/timing/drawings/models/drawing-schedule.ts';
import { packGraph, unpackGraph, type GraphTransferContainer, type PackedGraph } from '#lib/platform/transfer/models/graph-transfer.ts';
import type { PaintingBrushOf } from './painting-deposit-compile.ts';
import type { PaintingSelectionCompiled, PaintingSelectionCompileOptions } from './painting-document-compile.ts';
import type { BrushRef, NodeKey, PaintingDocument } from './painting-document.ts';
import type { PaintingProblem } from './painting-problem.ts';
import { paintingValuesKey, type PaintingPropertyRecord } from './painting-properties.ts';
import type { PaintingTree } from './painting-tree.ts';

/** A selection of a drawing to compile, as it crosses: its layers (all when left out) and its boil tokens by key. */
export type PaintingSelectionAsk = { readonly layers?: readonly NodeKey[]; readonly redraw?: readonly (readonly [NodeKey, RedrawToken])[] };

/** A drawing asked for: source `source` (paintingSourceName) at checked `values`, and the selections of it to compile. */
export type PaintingDrawingAsk = { readonly source: string; readonly values: PaintingPropertyRecord; readonly selections: readonly PaintingSelectionAsk[] };

/** What a render's drawings list for a page: the sources served, and the selections to ask of each at first. */
export type PaintingDrawingsListed = { readonly sources: readonly string[]; readonly selections: Readonly<Record<string, readonly PaintingSelectionAsk[]>> };

/** A drawing as prepared: its evaluation's parts, and each asked selection compiled, in the ask's order. */
export type PaintingDrawingPrepared = {
  readonly document: PaintingDocument;
  readonly tree: PaintingTree;
  readonly warnings: readonly PaintingProblem[];
  readonly compiled: readonly PaintingSelectionCompiled[];
};

/** The key naming source `source` at `values` among drawings: an ask's, whatever selections it asks for. */
export const paintingDrawingKey = (source: string, values: PaintingPropertyRecord) => `${source}\u0000${paintingValuesKey(values)}`;

/** The compile options a selection ask stands for. */
export const paintingSelectionAskOptions = ({ layers, redraw }: PaintingSelectionAsk): PaintingSelectionCompileOptions => ({
  ...(layers && { layers }), ...(redraw && { redraw: new Map(redraw) }),
});

/** The ask for a selection compiled with `options`. */
export const paintingSelectionAskOf = ({ layers, redraw }: PaintingSelectionCompileOptions): PaintingSelectionAsk => ({
  ...(layers && { layers }), ...(redraw?.size && { redraw: [...redraw] }),
});

const brushName = ({ style, brush }: BrushRef) => JSON.stringify([style, brush]);

/** The name a brush crosses as, asked of every object a drawing holds: undefined for one that isn't a brush. */
export type PaintingBrushNamer = (value: GraphTransferContainer<StampBrush>) => string | undefined;

/**
 * A brushOf that names each brush it gives (so `packPaintingDrawing` sends the name, not the brush): `brushOf` as
 * given, and the name of a brush it gave.
 */
export function namingPaintingBrushOf(brushOf: PaintingBrushOf): { readonly brushOf: PaintingBrushOf; readonly nameOf: PaintingBrushNamer } {
  const names = new WeakMap<GraphTransferContainer<StampBrush>, string>();
  return {
    brushOf: (ref) => {
      const brush = brushOf(ref);
      names.set(brush, brushName(ref));
      return brush;
    },
    nameOf: (brush) => names.get(brush),
  };
}

/** `prepared` as one buffer, each brush `nameOf` names crossing as its name. */
export function packPaintingDrawing(prepared: PaintingDrawingPrepared, nameOf: PaintingBrushNamer): PackedGraph<PaintingDrawingPrepared, StampBrush> {
  // A document's hand may hold a pressure curve, a function, which can't cross: packGraph throws, and the page
  // evaluates that drawing itself.
  return packGraph<PaintingDrawingPrepared, StampBrush>(prepared, { externalOf: nameOf });
}

/** The drawing packPaintingDrawing packed in `buffer`, each brush the one `brushOf` gives for its name. */
export function unpackPaintingDrawing(buffer: ArrayBuffer, brushOf: PaintingBrushOf): PaintingDrawingPrepared {
  const external = (name: string) => {
    // SAFETY: packPaintingDrawing names a brush by brushName, a JSON pair of its style and brush.
    const [style, brush] = JSON.parse(name) as [string, string];
    return brushOf({ style, brush });
  };
  const packed: PackedGraph<PaintingDrawingPrepared, StampBrush> = buffer;
  return unpackGraph(packed, { external });
}
