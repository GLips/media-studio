// workspace-paint-kit-brush-numbers.ts: `studio brushes describe`'s reading of a workspace kit, its brushes resolved
// from the packs imported on this machine, as a painting resolves them.

import { paintKitBrushNumbers, type PaintKitBrushNumbers } from '../models/paint-kit-brush-numbers.ts';
import { readWorkspacePaintKit } from './workspace-pigment-kit.ts';

/** `name`, a kit in `kitsDir`, its roles as numbers to plan by. Throws as readWorkspacePaintKit does. */
export async function readWorkspaceKitBrushNumbers(kitsDir: string, name: string): Promise<PaintKitBrushNumbers[]> {
  const { kit, resolved } = await readWorkspacePaintKit(kitsDir, name, 'brushes describe');
  return paintKitBrushNumbers(resolved, kit.brushes);
}
