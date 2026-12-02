// painting-placements-packed.ts: painting sources compiled at their values, for their placements alone, packed for
// another process to adopt (stamp-placements-transfer.ts): how a render places its paintings once for all its pages.
// A source that won't load or compile here is left to the pages, which place it themselves. Node only.

import { stampPlacementsShareable } from '#lib/paint/painting/models/stamp-deposit-placement.ts';
import { stampPlacementsFramed, stampPlacementsPacked } from '#lib/paint/painting/models/stamp-placements-transfer.ts';
import { compilePaintingSelection } from '../models/painting-document-compile.ts';
import { checkPaintingSourceFile } from './painting-source-load.ts';
import { createPaintingWorkspaceBrushes } from './painting-workspace-brushes.ts';

/** What packing placements made: the buffer, how many placements it holds, and each source left out, why. */
export type PaintingPlacementsPacked = { readonly buffer: ArrayBuffer; readonly placements: number; readonly skipped: readonly string[] };

/**
 * A placer of painting sources, one at a time (`place`), at their values, as the workspace's styles resolve their
 * brushes; `packed` packs every placement they made.
 */
export function createPaintingPlacer() {
  const brushes = createPaintingWorkspaceBrushes('placing a render\'s paintings');
  const skipped: string[] = [];
  return {
    async place(file: string): Promise<void> {
      try {
        const { evaluation } = await checkPaintingSourceFile(file, {});
        if (!evaluation) return;
        await brushes.read(evaluation);
        compilePaintingSelection(evaluation, brushes.brushOf);
      } catch (error) {
        skipped.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    packed(): PaintingPlacementsPacked {
      const shared = stampPlacementsShareable();
      return { buffer: stampPlacementsPacked(shared), placements: shared.length, skipped };
    },
  };
}

/** Several placers' packed placements as the pieces to send one after another (stampPlacementsFramed). */
export const paintingPlacementsFramed = (packed: readonly PaintingPlacementsPacked[]): Uint8Array[] => stampPlacementsFramed(packed.map(({ buffer }) => buffer));
