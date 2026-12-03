// node-paint-kits.ts: `@paint-kits` for code that loads a video in Node (a timeline test, the clock,
// the sound check), where no bundle wrote one. A scene reads its kit's brushes and palette when it's defined, so
// every kit in work/paint-kits/ is here, each image its file URL, as tsx-test-hooks.ts gives any asset. The hooks
// resolve `@paint-kits` to this module.
//
// Negative space: it doesn't check a kit's packs as a bundle does. Nothing in Node paints; a pack that isn't
// imported leaves its manifest out, and a scene asking for the kit throws naming the brush it lacks.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { STUDIO_PAINT_KITS_DIR } from '#lib/platform/project/engine/studio-project.ts';
import { readImportedStampPaintPack } from '#lib/paint/brush-packs/engine/stamp-paint-pack-files.ts';
import { STAMP_PAINT_PACK_MANIFEST } from '#lib/paint/brush-packs/models/stamp-paint-pack.ts';
import type { BundledPaintKits } from '../models/paint-kit.ts';
import { importPaintKit } from './paint-kit-probe-medium.ts';
import { readPaintKitPacks, paintKitStoredProfiles } from './paint-kit-packs.ts';

/** Every workspace kit, as a bundle would serve it, with every file its imported packs list and its brushes' profiles. */
async function readNodePaintKits(kitsDir: string): Promise<BundledPaintKits> {
  const names = existsSync(kitsDir) ? readdirSync(kitsDir) : [];
  return Object.fromEntries((await Promise.all(names.map(async (name) => {
    const kit = await importPaintKit(kitsDir, name);
    if (!kit) return [];
    const dir = join(kitsDir, name);
    const imported = Object.keys(kit.packs).flatMap((pack) => {
      const read = readImportedStampPaintPack(join(dir, 'brushes', pack));
      return read ? [{ pack, ...read }] : [];
    });
    // Raw JSON, as a bundle serves it: paintKit reads each manifest itself, and a read one doesn't read again.
    const manifests = Object.fromEntries(imported.map(({ pack, dir: generation }) => [pack, JSON.parse(readFileSync(join(generation, STAMP_PAINT_PACK_MANIFEST), 'utf8'))]));
    const read = readPaintKitPacks(kitsDir, name, kit, Object.fromEntries(imported.map(({ pack, dir: generation, manifest }) => [pack, { dir: generation, manifest }])));
    const profiles = paintKitStoredProfiles(read);
    const images = Object.fromEntries(imported.flatMap(({ pack, dir: generation, manifest }) =>
      manifest.files.map((file) => [`${pack}/${file}`, pathToFileURL(join(generation, file)).href])));
    return [[name, { kit, manifests, profiles, images }] as const];
  }))).flat());
}

export default await readNodePaintKits(STUDIO_PAINT_KITS_DIR);
