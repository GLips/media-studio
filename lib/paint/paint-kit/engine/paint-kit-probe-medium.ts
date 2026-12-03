// paint-kit-probe-medium.ts: a workspace kit read from its paint-kit.ts in Node, and the medium its brushes are probed in
// when its packs are imported (vid-119): its own paper and paint, so a brush's visible offset is where its paint reads
// as ended there.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readImportedStampPaintPack, stampPaintPackDir } from '#lib/paint/brush-packs/engine/stamp-paint-pack-files.ts';
import { STAMP_BRUSH_PROBE_BARE_MEDIUM, stampBrushProbeMediumKey, type StampBrushProbeMedium } from '#lib/paint/brush-packs/models/stamp-brush-profile-probes.ts';
import { paintKitProbeMedium, type PaintKit } from '../models/paint-kit.ts';

/** `name`'s paint-kit.ts in `kitsDir`, imported; null for a kit with none yet. */
export async function importPaintKit(kitsDir: string, name: string): Promise<PaintKit | null> {
  const file = join(kitsDir, name, 'paint-kit.ts');
  if (!existsSync(file)) return null;
  // SAFETY: a workspace kit's paint-kit.ts default-exports a PaintKit (`satisfies PaintKit`), which the workspace typecheck holds.
  return (await import(pathToFileURL(file).href) as { default: PaintKit }).default;
}

/**
 * The medium `kit` (a folder of `kitsDir`) probes its brushes in, and its key as its packs are imported now
 * (stampBrushProbeMediumKey): what a profile measured in it is checked against. A kit with no paint-kit.ts yet has none
 * of its own, so its brushes are probed bare.
 */
export async function readPaintKitProbeMedium(kitsDir: string, kit: string): Promise<{ medium: StampBrushProbeMedium; key: string }> {
  const read = await importPaintKit(kitsDir, kit);
  const medium = read ? paintKitProbeMedium(kit, read) : STAMP_BRUSH_PROBE_BARE_MEDIUM;
  const archives = Object.fromEntries(Object.keys(read?.packs ?? {}).flatMap((pack) => {
    const imported = readImportedStampPaintPack(stampPaintPackDir({ kitsDir, kit, pack }));
    return imported ? [[pack, imported.manifest.source.sha256] as const] : [];
  }));
  return { medium, key: stampBrushProbeMediumKey(medium, archives) };
}
