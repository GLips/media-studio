// workspace-pigment-kit.ts: a workspace kit read from disk, its brushes resolved from the packs imported on this
// machine as served to a page (readWorkspacePaintKit), and as a page that paints in pigment (a study sheet, a
// painting source's still) takes it. Each page picks its own brushes; the reading is shared.

import type { StampBrush } from '#lib/paint/brush/models/stamp-brush.ts';
import { readServedStampPaintPack, type ServedStampPaintPack } from '#lib/paint/brush-packs/engine/stamp-paint-pack-files.ts';
import { stampPaintPackKey, type StampPaintPackUrls } from '#lib/paint/brush-packs/models/stamp-paint-pack-urls.ts';
import type { StampPaintPaper } from '#lib/paint/painting/models/stamp-paint-recipe-types.ts';
import type { StampPigmentMixing } from '#lib/paint/painting/models/stamp-pigment-paint.ts';
import { resolvePaintKit, type ResolvedPaintKit, type PaintKit } from '../models/paint-kit.ts';
import { importPaintKit } from './paint-kit-probe-medium.ts';
import { readPaintKitPacks, paintKitProfiledPacks } from './paint-kit-packs.ts';

/** A workspace kit read: its paint-kit.ts, it resolved, and each of its packs as served, by pack. */
export type WorkspacePaintKit = { kit: PaintKit; resolved: ResolvedPaintKit; served: Readonly<Record<string, ServedStampPaintPack>> };

/**
 * `name`, a kit in `kitsDir`, which `who` (named in errors) reads. Throws for a kit with no paint-kit.ts, a pack not
 * imported, or a brush its pack lacks.
 */
export async function readWorkspacePaintKit(kitsDir: string, name: string, who: string): Promise<WorkspacePaintKit> {
  const kit = await importPaintKit(kitsDir, name);
  if (!kit) throw new Error(`${who}: ${name} has no paint-kit.ts in ${kitsDir}`);
  const served = Object.fromEntries(Object.keys(kit.packs).map((pack) => [pack, readServedStampPaintPack(kitsDir, name, pack)]));
  const read = readPaintKitPacks(kitsDir, name, kit, served);
  const resolved = resolvePaintKit(name, kit, paintKitProfiledPacks(read));
  return { kit, resolved, served };
}

/** A workspace kit painting in pigment, as a page paints with it. `brushOf` throws for a brush it lacks. */
export type WorkspacePigmentKit = { brushOf: (brush: string) => StampBrush; paper: StampPaintPaper; mixing: StampPigmentMixing; packUrls: StampPaintPackUrls };

/** `name`, a kit in `kitsDir`, which `sheet` (named in errors) needs to paint in pigment. */
export async function readWorkspacePigmentKit(kitsDir: string, name: string, sheet: string): Promise<WorkspacePigmentKit> {
  const { resolved, served } = await readWorkspacePaintKit(kitsDir, name, sheet);
  if (resolved.mixing.kind !== 'pigment') throw new Error(`${sheet}: ${name} paints in flat colour, and the sheet paints in pigment`);
  return {
    brushOf: (brush) => {
      const found = resolved.brushes[brush];
      if (!found) throw new Error(`${sheet}: ${name} has no brush ${brush}`);
      return found;
    },
    paper: resolved.paper, mixing: resolved.mixing,
    packUrls: Object.fromEntries(Object.entries(served).map(([pack, { url }]) => [stampPaintPackKey(name, pack), url])),
  };
}
