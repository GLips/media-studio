// stamp-paint-pack-files.ts: how a pack lives in work/paint-kits/<kit>/brushes/<pack>/, written by every brush importer
// (import-procreate-pack.ts, import-photoshop-pack.ts) and read by everything that paints with one. An import writes
// a whole generation, generations/<id>/ (the manifest and every image it lists), then renames `current` over the old
// pointer to name it, so a reader sees one generation whole or the one before. Everything else in the pack's folder
// (its profiles/, a sheet's fidelity/, Photoshop's reference/) sits beside the generations and outlives them. Also
// here: the lock imports into one pack take turns by, and brush images written as downsized grey PNGs.

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { runFfmpeg } from '#lib/platform/ffmpeg/engine/ffmpeg.ts';
import { releaseStudioLockFile, tryStudioLockFile, type StudioLockFileHold } from '#lib/platform/files/engine/studio-lock-file.ts';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { readStampPaintPack, STAMP_PAINT_PACK_MANIFEST, type StampPaintPack } from '../models/stamp-paint-pack.ts';

/** The file in a pack's folder naming its current generation, and the folder its generations sit in. */
export const STAMP_PACK_CURRENT = 'current', STAMP_PACK_GENERATIONS = 'generations';

/**
 * The folder of `packDir`'s current generation, where its manifest and images are; undefined when it isn't imported.
 * A pack from before generations, its manifest straight in its folder, reads as not imported: import it again.
 */
export function stampPaintPackGenerationDir(packDir: string): string | undefined {
  const pointer = join(packDir, STAMP_PACK_CURRENT);
  return existsSync(pointer) ? join(packDir, STAMP_PACK_GENERATIONS, readFileSync(pointer, 'utf8').trim()) : undefined;
}

/**
 * The pack imported into `packDir`: its current generation's folder, resolved once so every file read from it is of
 * one import, and its manifest read through readStampPaintPack. Throws naming the folder when it isn't imported.
 */
export function readStampPaintPackGeneration(packDir: string): { dir: string; manifest: StampPaintPack } {
  const read = readImportedStampPaintPack(packDir);
  if (!read) throw new Error(`${packDir} isn't imported; run studio brushes import first`);
  return read;
}

/**
 * An imported pack as a browser page over the kits folder reads it (the fidelity sheet, the studies, the gate):
 * its folder (where its fidelity/ and reference/ are), its current generation's folder and manifest, resolved once,
 * and that generation's URL under the kits folder, served at /files/.
 */
export type ServedStampPaintPack = { packDir: string; dir: string; manifest: StampPaintPack; url: string };

/** `kit`'s pack `pack` in `kitsDir`, read as ServedStampPaintPack; throws as readStampPaintPackGeneration does. */
export function readServedStampPaintPack(kitsDir: string, kit: string, pack: string): ServedStampPaintPack {
  const packDir = join(kitsDir, kit, 'brushes', pack), { dir, manifest } = readStampPaintPackGeneration(packDir);
  return { packDir, dir, manifest, url: `/files/${relative(kitsDir, dir).split(sep).join('/')}` };
}

/** As readStampPaintPackGeneration, but undefined for a pack that isn't imported. `packDir` is `<kit>/brushes/<pack>`. */
export function readImportedStampPaintPack(packDir: string): { dir: string; manifest: StampPaintPack } | undefined {
  const dir = stampPaintPackGenerationDir(packDir);
  if (!dir) return undefined;
  const file = join(dir, STAMP_PAINT_PACK_MANIFEST);
  try {
    return { dir, manifest: readStampPaintPack(JSON.parse(readFileSync(file, 'utf8')), basename(dirname(dirname(packDir)))) };
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}; import it again with studio brushes import`, { cause: error });
  }
}

/** The pack imported into `packDir`, for a reader of its manifest alone (readStampPaintPackGeneration). */
export const readStampPaintPackDir = (packDir: string): StampPaintPack => readStampPaintPackGeneration(packDir).manifest;

/** Where a pack lives: `<kitsDir>/<kit>/brushes/<pack>/`. */
export type StampPaintPackPlace = { kitsDir: string; kit: string; pack: string };
export type ImportStampPaintPackOptions = StampPaintPackPlace & { archive: string };

/** `place`'s folder. */
export const stampPaintPackDir = ({ kitsDir, kit, pack }: StampPaintPackPlace) => join(kitsDir, kit, 'brushes', pack);

/** A brush's or paper's name as a file name: lowercase letters, digits and dashes; empty for a name in another script. */
export const stampPackSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function fitWithin(width: number, height: number, max: number) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const STAMP_PACK_LOCK_POLL_MS = 500;

/**
 * Takes `lock` for this import (tryStudioLockFile: one whose process has gone, a killed import, is taken over),
 * waiting while a live process holds it, its holder named once (`told`, the pid last named).
 */
async function takeStampPackLock(lock: string, waiting: string, told?: number): Promise<StudioLockFileHold> {
  const tried = tryStudioLockFile(lock);
  if ('held' in tried) return tried.held;
  const { pid } = tried.holder;
  if (told !== pid) process.stderr.write(`brushes import: waiting for process ${pid}, importing into ${waiting} now (${lock})\n`);
  await sleep(STAMP_PACK_LOCK_POLL_MS);
  return takeStampPackLock(lock, waiting, pid);
}

/**
 * Holds `brushes/.<pack>.lock` while `body` runs (an import's generation switch, and the profiles it stores), so two
 * imports into one pack take turns and the second measures only what the first left unstored.
 */
export async function withStampPackLock<T>({ kitsDir, kit, pack }: StampPaintPackPlace, body: () => Promise<T>): Promise<T> {
  const brushesDir = join(kitsDir, kit, 'brushes');
  mkdirSync(brushesDir, { recursive: true });
  const hold = await takeStampPackLock(join(brushesDir, `.${pack}.lock`), `${kit}'s ${pack}`);
  try {
    return await body();
  } finally {
    releaseStudioLockFile(hold);
  }
}

/** A new generation's folder name: sorts by when it was written, and never repeats. */
const stampPackGenerationName = () => `${new Date().toISOString().replace(/[-:.]/g, '')}-${randomUUID().slice(0, 8)}`;

/** Refuses an archive an import can't read from: missing, or among the generations an import replaces. */
export function checkStampPaintPackArchive({ archive, ...place }: ImportStampPaintPackOptions) {
  if (!existsSync(archive)) throw new Error(`brushes import: ${archive} doesn't exist`);
  const generations = join(stampPaintPackDir(place), STAMP_PACK_GENERATIONS);
  if (resolve(archive).startsWith(`${resolve(generations)}${sep}`)) throw new Error(`brushes import: ${archive} is inside ${generations}, which an import replaces; keep the pack elsewhere`);
}

/**
 * Runs `write` into a new generation's folder, then names it `current` by one rename: a reader sees the previous import
 * or the new one whole, and a failed import leaves the previous one current. Older generations go after the switch, as
 * far as they can; one left behind is never current again.
 */
export async function replaceStampPaintPack<T>(place: StampPaintPackPlace, write: (generation: string) => T | Promise<T>): Promise<T & { dir: string }> {
  const { kit, pack } = place;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(pack) || !/^[a-z0-9][a-z0-9-]*$/.test(kit)) throw new Error('brushes import: --kit and --pack are lowercase names: letters, digits and dashes');
  const dir = stampPaintPackDir(place), generations = join(dir, STAMP_PACK_GENERATIONS);
  return withStampPackLock(place, async () => {
    const name = stampPackGenerationName(), generation = join(generations, name), pointer = join(dir, `.${STAMP_PACK_CURRENT}-${name}`);
    mkdirSync(generation, { recursive: true });
    let written: T;
    try {
      written = await write(generation);
      writeFileSync(pointer, `${name}\n`);
      renameSync(pointer, join(dir, STAMP_PACK_CURRENT));
    } catch (error) {
      rmSync(pointer, { force: true });
      rmSync(generation, { recursive: true, force: true });
      throw error;
    }
    for (const old of readdirSync(generations).filter((entry) => entry !== name)) {
      try {
        rmSync(join(generations, old), { recursive: true, force: true });
      } catch {
        // Best effort, by design: the switch has happened, and the next import deletes what's left.
      }
    }
    return { dir, ...written };
  });
}

/** A PNG's size, from its IHDR chunk. */
const pngSize = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

/** A brush image from a PNG as a grey PNG, downsized to fit `max` and negated when asked (to make dark paint). */
export function writeStampPackPng(png: Buffer, max: number, negate: boolean, out: string) {
  const { width, height } = fitWithin(pngSize(png).width, pngSize(png).height, max);
  withStudioTemp('brush-image', (dir) => {
    writeFileSync(join(dir, 'in.png'), png);
    const filters = [`scale=${width}:${height}:flags=area`, 'format=gray', ...(negate ? ['negate'] : [])].join(',');
    runFfmpeg(['-nostdin', '-v', 'error', '-i', join(dir, 'in.png'), '-vf', filters, '-y', out]);
  });
}

/** A brush image from grey pixels, row by row, as a grey PNG: mirrored and negated when asked, downsized to fit `max`. */
export function writeStampPackGray(
  image: { width: number; height: number; pixels: Uint8Array }, max: number, out: string, { negate = false, flipX = false, flipY = false } = {},
) {
  const { width, height } = fitWithin(image.width, image.height, max);
  withStudioTemp('brush-image', (dir) => {
    writeFileSync(join(dir, 'in.raw'), image.pixels);
    const filters = [...(flipX ? ['hflip'] : []), ...(flipY ? ['vflip'] : []), `scale=${width}:${height}:flags=area`, ...(negate ? ['negate'] : [])].join(',');
    runFfmpeg(['-nostdin', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${image.width}x${image.height}`, '-i', join(dir, 'in.raw'), '-vf', filters, '-y', out]);
  });
}
