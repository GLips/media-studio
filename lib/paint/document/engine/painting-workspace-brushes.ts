// painting-workspace-brushes.ts: brushes for compiling paintings in Node, from the workspace's kits, each kit
// read once however many paintings name it: how a render's Node side compiles what its pages will paint.

import { STUDIO_PAINT_KITS_DIR } from '#lib/platform/project/engine/studio-project.ts';
import { readWorkspacePaintKit } from '#lib/paint/paint-kit/engine/workspace-pigment-kit.ts';
import type { StampBrush } from '#lib/paint/brush/models/stamp-brush.ts';
import type { ResolvedPaintKit } from '#lib/paint/paint-kit/models/paint-kit.ts';
import { paintingBrushRefs } from '../models/painting-brush-refs.ts';
import type { PaintingBrushOf } from '../models/painting-deposit-compile.ts';
import { namingPaintingBrushOf } from '../models/painting-drawing-transfer.ts';
import type { PaintingEvaluation } from '../models/painting-source.ts';

/**
 * The workspace's brushes for `who` (named in errors): `read` reads the kits an evaluation names, after which
 * `brushOf` resolves its brushes, one function for every evaluation, each brush named (`nameOf`) as it crosses to a page.
 */
export function createPaintingWorkspaceBrushes(who: string) {
  const reading = new Map<string, Promise<ResolvedPaintKit>>(), read = new Map<string, ResolvedPaintKit>();
  const kitOf = (name: string) => {
    let kit = reading.get(name);
    if (!kit) {
      kit = readWorkspacePaintKit(STUDIO_PAINT_KITS_DIR, name, who).then(({ resolved }) => resolved);
      reading.set(name, kit);
    }
    return kit;
  };
  const named = namingPaintingBrushOf(({ kit, brush }) => {
    // SAFETY: a kit's brushes are StampBrushes by name; a missing one throws below, as a page's would.
    const found = (read.get(kit)?.brushes as Readonly<Record<string, StampBrush>> | undefined)?.[brush];
    if (!found) throw new Error(`the kit ${kit} has no brush ${brush}`);
    return found;
  });
  return {
    async read(evaluation: PaintingEvaluation): Promise<void> {
      const names = new Set(paintingBrushRefs(evaluation.tree).map(({ kit }) => kit));
      for (const [kitName, kit] of await Promise.all([...names].map(async (each) => [each, await kitOf(each)] as const))) read.set(kitName, kit);
    },
    brushOf: named.brushOf satisfies PaintingBrushOf,
    nameOf: named.nameOf,
  };
}
