// render-paint-cache.ts: solved paint kept on disk between renders, so a project rendered again after a small edit,
// or none, starts nearly warm. A page's sheet solves (stamp-sheet-disk.ts) ask it for their decisions by state key and
// give it the decisions they make. Node keeps each as an opaque file, under a namespace that changes with the studio's
// code and the workspace's styles; the oldest are pruned past a cap. Nothing checks what it serves: deleting the folder
// (paintCacheDir) is the cure for anything stale. Node only.
//
// Negative space: no films. Replaying known decisions repaints a sheet faster than its films cross back from disk:
// the oil look's 828 films were 2.7 GB a drawing.

import { createHash } from 'node:crypto';
import { mkdir, opendir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, join, relative } from 'node:path';
import { studioUserCacheDir } from '#lib/platform/temp/engine/studio-user-cache.ts';
import { listenOnRenderLoopback } from '#lib/platform/browser/engine/render-loopback.ts';

/** Where solved paint is kept, every namespace's (STUDIO_PAINT_CACHE moves it): delete it to start every painting cold. */
export const paintCacheDir = () => process.env.STUDIO_PAINT_CACHE || studioUserCacheDir('paint-cache');

/** The most the folder holds, bytes; the least recently used files go first past it. */
export const PAINT_CACHE_BYTES = 8 * 2 ** 30;

/** Bytes written between prunes: a render's growth past the cap is at most this. */
const PRUNE_EVERY_BYTES = 2 ** 30;

/** Bumped when what a page sends changes its shape, so files of the old shape are never read. */
const PAINT_CACHE_FORMAT = 3;

/**
 * Where the code a solve runs starts: the solving of a painting's sheets, and the compile that makes their programs
 * and keys. A namespace hashes every module they import, so an edit elsewhere in the studio keeps the cache.
 */
const NAMESPACE_ROOTS = ['lib/paint/document/studio/painting-sheets-solve.ts', 'lib/paint/document/models/painting-document-compile.ts'];

/** What else names a namespace: the locked dependencies, and the styles' files by stat. */
const NAMESPACE_LOCK = 'package-lock.json', NAMESPACE_STYLES = join('work', 'styles');

/** Every file under `dir`, recursively; none for a missing one. */
async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).toSorted();
}

/** A module specifier in TypeScript source: a static or a dynamic import's, an export's from. */
const IMPORTED = /(?:from|import)\s*\(?\s*'([^']+)'/g;

/** `roots` and every module of the studio's at `root` they import, transitively, each with its text. */
async function modulesFrom(root: string, roots: readonly string[]): Promise<Map<string, Buffer>> {
  const read = new Map<string, Buffer>();
  /** Reads `wave`, then the modules it imports that aren't read yet. */
  const readWave = async (wave: readonly string[]): Promise<void> => {
    if (!wave.length) return;
    // A specifier the pattern finds in a comment may name no file.
    const texts = await Promise.all(wave.map(async (file) => [file, await readFile(file).catch(() => null)] as const));
    const next = new Set<string>();
    for (const [file, text] of texts) {
      if (!text) continue;
      read.set(file, text);
      for (const [, specifier] of text.toString('utf8').matchAll(IMPORTED)) {
        if (specifier.startsWith('#lib/')) next.add(join(root, 'lib', specifier.slice('#lib/'.length)));
        else if (specifier.startsWith('.')) next.add(join(dirname(file), specifier));
      }
    }
    await readWave([...next].filter((file) => !read.has(file)));
  };
  await readWave(roots.map((file) => join(root, file)));
  return read;
}

/**
 * The namespace solved paint is kept under for the checkout at `root`: the code a solve runs (NAMESPACE_ROOTS and what
 * they import), the lockfile, and the styles' paths, sizes and times (brush images are hundreds of MB, too many to
 * read each render). Any change starts a fresh namespace; the old one ages out.
 */
export async function paintCacheNamespace(root: string): Promise<string> {
  const hash = createHash('sha256').update(`format ${PAINT_CACHE_FORMAT}\n`);
  const modules = await modulesFrom(root, NAMESPACE_ROOTS);
  for (const file of [...modules.keys()].toSorted()) hash.update(`${relative(root, file)}\n`).update(modules.get(file)!);
  hash.update(await readFile(join(root, NAMESPACE_LOCK)));
  const styles = await filesUnder(join(root, NAMESPACE_STYLES));
  for (const [i, { size, mtimeMs }] of (await Promise.all(styles.map((file) => stat(file)))).entries()) hash.update(`${relative(root, styles[i])} ${size} ${mtimeMs}\n`);
  return hash.digest('hex').slice(0, 24);
}

/** A key's file name: its hash, as keys are long and hold `|`. */
const fileOf = (key: string) => `${createHash('sha256').update(key).digest('hex')}.bin`;

/** The whole body of `request`. */
async function bodyOf(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  // SAFETY: a request with no encoding set reads as Buffers.
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** A file's bytes, its time touched as used; null for none. */
async function readUsed(file: string): Promise<Buffer | null> {
  const bytes = await readFile(file).catch(() => null);
  if (bytes) {
    const now = new Date();
    await utimes(file, now, now).catch(() => {});
  }
  return bytes;
}

/** `bytes` written to `file` whole: through a temporary file renamed over it, so a reader never sees part of one. */
async function writeWhole(file: string, bytes: Uint8Array): Promise<void> {
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(temporary, bytes);
  await rename(temporary, file);
}

/** Files stat'd at once while walking the cache. */
const STAT_BATCH = 256;

/** Each file under `dir` with its size and time last used, one directory open and STAT_BATCH stats at a time. */
async function eachCachedFile(dir: string, visit: (file: string, size: number, mtimeMs: number) => Promise<void> | void): Promise<void> {
  let batch: string[] = [];
  const flush = async () => {
    const stats = await Promise.all(batch.map((file) => stat(file).catch(() => null)));
    for (const [i, found] of stats.entries()) if (found) await visit(batch[i], found.size, found.mtimeMs);
    batch = [];
  };
  const walk = async (folder: string): Promise<void> => {
    const handle = await opendir(folder).catch(() => null);
    if (!handle) return;
    for await (const entry of handle) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && batch.push(path) >= STAT_BATCH) await flush();
    }
  };
  await walk(dir);
  await flush();
}

/**
 * Deletes the least recently used files under `dir` until it holds at most `cap` bytes. It never holds the file list:
 * the cache holds millions of memo files, and a list of them filled a 4 GB heap. One walk finds the newest time that
 * must go; a second deletes every file no newer.
 */
export async function prunePaintCache(dir: string, cap: number): Promise<void> {
  const sizes: number[] = [], times: number[] = [];
  await eachCachedFile(dir, (_file, size, mtimeMs) => void (sizes.push(size), times.push(mtimeMs)));
  let held = sizes.reduce((sum, size) => sum + size, 0), cutoff = -Infinity;
  for (const i of Uint32Array.from(times.keys()).toSorted((a, b) => times[a] - times[b])) {
    if (held <= cap) break;
    held -= sizes[i];
    cutoff = times[i];
  }
  if (cutoff === -Infinity) return;
  // A file used since the first walk has a newer time, so it stays.
  await eachCachedFile(dir, (file, _size, mtimeMs) => (mtimeMs <= cutoff ? rm(file, { force: true }) : undefined));
}

/**
 * A memo's rank: what it knows of its entry, an entry past a prefix (0), its decision (1), its decision with its
 * report (2). One never replaces a higher, so a page knowing less never makes another solve again.
 */
type PaintMemoPut = readonly [key: string, rank: number, memo: string];

/** A render's solved-paint cache: where its pages ask. */
export type PaintCacheServed = { readonly url: string };

/**
 * Serves namespace `namespace` of the cache at `dir` to a render's pages, pruned to `cap` bytes as it starts and grows:
 * - `POST /memos` (state keys): the memos known of them, `[key, memo]` pairs
 * - `POST /memos/put` (PaintMemoPuts): memos learned
 */
export async function servePaintCache({ dir = paintCacheDir(), namespace, cap = PAINT_CACHE_BYTES }: { dir?: string; namespace: string; cap?: number }): Promise<PaintCacheServed> {
  const memos = join(dir, namespace, 'memos');
  await mkdir(memos, { recursive: true });
  // Prunes run one at a time, each after the last.
  let pruning = prunePaintCache(dir, cap), written = 0;
  const wrote = (bytes: number) => {
    written += bytes;
    if (written < PRUNE_EVERY_BYTES) return;
    written = 0;
    pruning = pruning.then(() => prunePaintCache(dir, cap));
  };
  const memoRanks = new Map<string, number>();
  /** A memo's file holds its rank, a newline, then the memo. */
  const memoOf = async (key: string) => {
    const bytes = await readUsed(join(memos, fileOf(key)));
    if (!bytes) return null;
    const text = bytes.toString('utf8'), split = text.indexOf('\n');
    return { rank: Number(text.slice(0, split)), memo: text.slice(split + 1) };
  };

  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', 'http://cache');
    if (url.pathname === '/memos' && request.method === 'POST') {
      // SAFETY: only stamp-sheet-disk.ts asks, with an array of keys.
      const keys = JSON.parse((await bodyOf(request)).toString('utf8')) as string[];
      const found = (await Promise.all(keys.map(async (key) => [key, (await memoOf(key))?.memo] as const))).filter(([, memo]) => memo !== undefined);
      return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(found));
    }
    if (url.pathname === '/memos/put' && request.method === 'POST') {
      // SAFETY: only stamp-sheet-disk.ts puts, with PaintMemoPuts.
      const puts = JSON.parse((await bodyOf(request)).toString('utf8')) as PaintMemoPut[];
      await Promise.all(puts.map(async ([key, rank, memo]) => {
        const known = memoRanks.get(key) ?? (await memoOf(key))?.rank ?? -1;
        if (rank < known) return;
        memoRanks.set(key, rank);
        const bytes = Buffer.from(`${rank}\n${memo}`);
        await writeWhole(join(memos, fileOf(key)), bytes);
        wrote(bytes.byteLength);
      }));
      return response.writeHead(204).end();
    }
    return response.writeHead(404).end();
  };

  const server = createServer((request, response) => {
    response.setHeader('access-control-allow-origin', '*');
    response.setHeader('access-control-allow-methods', 'POST');
    response.setHeader('access-control-allow-headers', 'content-type');
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    answer(request, response).catch((error: Error) => {
      response.writeHead(500, { 'content-type': 'text/plain' }).end(error.message);
    });
  });
  const port = await listenOnRenderLoopback(server);
  return { url: `http://127.0.0.1:${port}` };
}
