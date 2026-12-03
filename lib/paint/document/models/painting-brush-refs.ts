// painting-brush-refs.ts: every brush a document's layers paint or mask with, each once: what a still's page needs
// resolved from the kits before it compiles the document.

import type { AnyApplication, Footprint } from './painting-document.ts';
import type { BrushRef } from '#lib/paint/brush/models/stamp-brush.ts';
import type { PaintingTree } from './painting-tree.ts';

/** Each brush `tree`'s layers name, by application, reserve or resist, and each one a swapped brush is sized as, each once. */
export function paintingBrushRefs(tree: PaintingTree): BrushRef[] {
  const refs = new Map<string, BrushRef>();
  const add = (ref: BrushRef) => {
    refs.set(`${ref.kit}/${ref.brush}`, ref);
    // A swapped brush is sized by the one it replaced, which must resolve too.
    if (ref.sizedAs) refs.set(`${ref.sizedAs.kit}/${ref.sizedAs.brush}`, ref.sizedAs);
  };
  const marked = (footprints: readonly Footprint[] | undefined) => {
    for (const footprint of footprints ?? []) if (footprint.kind !== 'region') add(footprint.brush);
  };
  for (const { node } of tree.layers) {
    for (const wash of node.washes) {
      marked(wash.prewet?.reserves);
      const applications: readonly AnyApplication[] = wash.applications;
      for (const application of applications) {
        add(application.brush);
        marked(application.reserves);
        for (const resist of application.resists ?? []) marked(resist.footprints);
      }
    }
  }
  return [...refs.values()];
}
