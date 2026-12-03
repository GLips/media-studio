// paint-kit-packs.ts: a kit's packs as imported on this machine, read in Node with the profile stored for each brush
// the kit names, at its key now (lib/paint/brush-packs/engine/stamp-brush-profile-store.ts). A key hashes the brush's
// images, so it's found here, where the files are, and a bundle carries the profiles found: a project's bundle, Node's
// kits module and a workspace kit all resolve their brushes from this.
//
// Stays free of import.meta, as project-paint-kits.ts, which imports it, must.

import { readStampPackBrushProfiles, type StampPaintPackGeneration } from '#lib/paint/brush-packs/engine/stamp-brush-profile-store.ts';
import { stampPaintPackDir } from '#lib/paint/brush-packs/engine/stamp-paint-pack-files.ts';
import { storedStampBrushProfile, type ProfiledStampPaintPack, type StoredStampBrushProfile } from '#lib/paint/brush-packs/models/stamp-paint-pack.ts';
import { paintKitProbeMediumKey, type PaintKit } from '../models/paint-kit.ts';

/** One of a kit's packs as read: its generation's folder, the pack as the kit paints from it, and each profile's file. */
export type PaintKitPackRead = { dir: string; profiled: ProfiledStampPaintPack; profileFiles: Readonly<Record<string, string>> };

/**
 * `kit`, named `name` in `kitsDir`, its packs imported as `generations` (one not imported left out): each with the
 * profile stored for every brush the kit names from it at its key now, in the medium the kit probes in.
 */
export function readPaintKitPacks(
  kitsDir: string, name: string, kit: PaintKit, generations: Readonly<Record<string, StampPaintPackGeneration>>,
): Record<string, PaintKitPackRead> {
  const mediumKey = paintKitProbeMediumKey(name, kit, Object.fromEntries(Object.entries(generations).map(([pack, { manifest }]) => [pack, manifest])));
  return Object.fromEntries(Object.entries(generations).map(([pack, generation]) => {
    const names = [...new Set(Object.values(kit.brushes).flatMap((role) => (role.pack === pack ? [role.brush] : [])))];
    const found = Object.entries(readStampPackBrushProfiles(stampPaintPackDir({ kitsDir, kit: name, pack }), generation, mediumKey, names));
    const profiled = { kit: name, pack, manifest: generation.manifest, profiles: Object.fromEntries(found.map(([brush, { profile }]) => [brush, profile])) };
    return [pack, { dir: generation.dir, profiled, profileFiles: Object.fromEntries(found.map(([brush, { file }]) => [brush, file])) }];
  }));
}

/** Each pack of `read` as its kit paints from it. */
export const paintKitProfiledPacks = (read: Readonly<Record<string, PaintKitPackRead>>): Record<string, ProfiledStampPaintPack> =>
  Object.fromEntries(Object.entries(read).map(([pack, { profiled }]) => [pack, profiled]));

/**
 * Each pack of `read`'s profiles by brush, as their files store them: what a kits module written for a bundle (Node's,
 * a served page's) carries, for paintKit to read as a bundle's imports.
 */
export const paintKitStoredProfiles = (read: Readonly<Record<string, PaintKitPackRead>>): Record<string, Record<string, StoredStampBrushProfile>> =>
  Object.fromEntries(Object.entries(read).map(([pack, { profiled }]) => [
    pack, Object.fromEntries(Object.entries(profiled.profiles).map(([brush, profile]) => [brush, storedStampBrushProfile(brush, profile)])),
  ]));
