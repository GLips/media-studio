// painting-workspace-brushes.ts: brushes for compiling paintings in Node, from the workspace's styles, each style
// read once however many paintings name it: how a render's Node side compiles what its pages will paint.

import { STUDIO_STYLES_DIR } from '#lib/platform/project/engine/studio-project.ts';
import { readWorkspaceStampPaintStyle } from '#lib/paint/style/engine/workspace-pigment-style.ts';
import type { StampBrush } from '#lib/paint/brush/models/stamp-brush.ts';
import type { ResolvedStampPaintStyle } from '#lib/paint/style/models/style.ts';
import { paintingBrushRefs } from '../models/painting-brush-refs.ts';
import type { PaintingBrushOf } from '../models/painting-deposit-compile.ts';
import { namingPaintingBrushOf } from '../models/painting-drawing-transfer.ts';
import type { PaintingEvaluation } from '../models/painting-source.ts';

/**
 * The workspace's brushes for `who` (named in errors): `read` reads the styles an evaluation names, after which
 * `brushOf` resolves its brushes, one function for every evaluation, each brush named (`nameOf`) as it crosses to a page.
 */
export function createPaintingWorkspaceBrushes(who: string) {
  const reading = new Map<string, Promise<ResolvedStampPaintStyle>>(), read = new Map<string, ResolvedStampPaintStyle>();
  const styleOf = (name: string) => {
    let style = reading.get(name);
    if (!style) {
      style = readWorkspaceStampPaintStyle(STUDIO_STYLES_DIR, name, who).then(({ resolved }) => resolved);
      reading.set(name, style);
    }
    return style;
  };
  const named = namingPaintingBrushOf(({ style, brush }) => {
    // SAFETY: a style's brushes are StampBrushes by name; a missing one throws below, as a page's would.
    const found = (read.get(style)?.brushes as Readonly<Record<string, StampBrush>> | undefined)?.[brush];
    if (!found) throw new Error(`the style ${style} has no brush ${brush}`);
    return found;
  });
  return {
    async read(evaluation: PaintingEvaluation): Promise<void> {
      const names = new Set(paintingBrushRefs(evaluation.tree).map(({ style }) => style));
      for (const [styleName, style] of await Promise.all([...names].map(async (each) => [each, await styleOf(each)] as const))) read.set(styleName, style);
    },
    brushOf: named.brushOf satisfies PaintingBrushOf,
    nameOf: named.nameOf,
  };
}
