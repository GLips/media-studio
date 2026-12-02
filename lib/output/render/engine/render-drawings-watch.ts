// render-drawings-watch.ts: what a resident drawings pool (render-drawings-daemon.ts) depends on, and whether any of
// it changed. Its workers loaded the project's whole video, but a drawing depends only on the studio's code and its
// painting's own imports: a scene edited leaves the pool warm, a painting or the studio edited replaces it. Node only.

import { readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAINTING_SOURCE_SUFFIX } from '#lib/paint/document/models/painting-source.ts';
import type { RenderDrawingsModules } from './render-drawings-worker.ts';

const filePath = (url: string) => (url.startsWith('file:') ? fileURLToPath(url) : null);
const installed = (path: string) => path.split(sep).includes('node_modules');

/**
 * The files `modules` says a pool's drawings depend on: every studio file under `studioRoot` they loaded, the files its
 * painting sources import, and the studio's lockfile, standing for its installed packages. Neither holds packages.
 */
export function renderDrawingsWatchedFiles(modules: RenderDrawingsModules, studioRoot: string): string[] {
  const importsOf = new Map<string, string[]>();
  for (const [from, to] of modules.imports) importsOf.set(from, [...(importsOf.get(from) ?? []), to]);
  const reached = new Set<string>(), pending = [...modules.paintings];
  for (let url = pending.pop(); url !== undefined; url = pending.pop()) {
    if (reached.has(url)) continue;
    reached.add(url);
    pending.push(...(importsOf.get(url) ?? []));
  }
  const lib = join(studioRoot, 'lib') + sep;
  const studio = modules.imports.flat().filter((url) => filePath(url)?.startsWith(lib));
  const files = [...reached, ...studio].map(filePath).filter((path): path is string => path !== null && !installed(path));
  return [...new Set([...files, join(studioRoot, 'package-lock.json')])].toSorted();
}

/** Whether any of `files` changed or went since `since` (ms since the epoch): a pool loaded before then is stale. */
export const renderDrawingsFilesChangedSince = (files: readonly string[], since: number): boolean =>
  files.some((file) => (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > since);

/**
 * The painting sources in `project`'s folder, wherever they sit, as a list a pool compares: a painting added is one its
 * workers never loaded, so it would go unserved until they're replaced.
 */
export function projectPaintingFilesListed(project: string): string[] {
  return readdirSync(project, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith(PAINTING_SOURCE_SUFFIX) && !file.split(sep).some((part) => part === 'node_modules' || part === 'out' || part.startsWith('.')))
    .map((file) => join(project, file)).toSorted();
}
