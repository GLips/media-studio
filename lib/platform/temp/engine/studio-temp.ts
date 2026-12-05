// ─── The studio's temp space: one root per process, removed however it ends ───
//
// Every temp folder the studio makes lives under <tmpdir>/media-studio/<pid>-<started>/, named by its process's
// identity (lib/platform/process). The root is made on first use and removed on exit, which a signal reaches through
// studio-signal-exit.ts; a step's own folder (withStudioTemp) goes in a finally. A kill -9, or a signal to a process
// without that policy, skips the exit, so making a root first sweeps its siblings whose process no longer runs. The
// structural check studio-temp refuses mkdtempSync and tmpdir() elsewhere, so this is the only way in.
//
// Negative space: Remotion's own remotion-v4.*-assets* folders sit in the temp dir beside this root, not under it;
// they're Remotion's to clean.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseStudioProcessName, processPidAlive, runningStudioProcesses, studioProcessName, thisStudioProcess } from '#lib/platform/process/engine/studio-process.ts';

/** Where every studio process keeps its root, one folder per process. */
const STUDIO_TEMP_HOME = join(tmpdir(), 'media-studio');

let processRoot: string | undefined;

/**
 * This process's temp root, made (and its dead siblings swept) on first call. A folder made directly in it lives
 * until the process ends; a step's folder should come from withStudioTemp instead, so it goes when the step does.
 */
export function studioTempRoot(): string {
  if (processRoot) return processRoot;
  sweepDeadStudioTempRoots();
  const root = join(STUDIO_TEMP_HOME, studioProcessName(thisStudioProcess()));
  mkdirSync(root, { recursive: true });
  process.once('exit', () => rmSync(root, { recursive: true, force: true }));
  processRoot = root;
  return root;
}

/**
 * Runs `step` with a fresh folder under the process root, named `<prefix>-…`, and removes it however `step` ends: when
 * it returns or throws, or, for an async step, when its promise settles. Returns what `step` does.
 */
export function withStudioTemp<T>(prefix: string, step: (dir: string) => T): T {
  const dir = mkdtempSync(join(studioTempRoot(), `${prefix}-`));
  const remove = () => rmSync(dir, { recursive: true, force: true });
  let result: T;
  try {
    result = step(dir);
  } catch (error) {
    remove();
    throw error;
  }
  if (result instanceof Promise) return result.finally(remove) as T;
  remove();
  return result;
}

/**
 * Removes every other process's root whose process no longer runs: what a crash or kill -9 left behind. A folder not
 * named by a process's identity isn't a root, and is left alone.
 */
function sweepDeadStudioTempRoots() {
  if (!existsSync(STUDIO_TEMP_HOME)) return;
  const mine = studioProcessName(thisStudioProcess());
  const roots = readdirSync(STUDIO_TEMP_HOME).flatMap((name) => {
    const identity = parseStudioProcessName(name);
    return identity && name !== mine ? [{ ...identity, name }] : [];
  });
  let running: Set<string>;
  try {
    running = new Set(runningStudioProcesses(roots).map(({ name }) => name));
  } catch (error) {
    // A restricted process can own a temp root while lacking permission to inspect its siblings.
    // A live pid might have been reused. Preserve that root until its identity can be checked.
    if (!(error instanceof Error && 'code' in error && (error.code === 'EPERM' || error.code === 'EACCES'))) throw error;
    running = new Set(roots.filter(({ pid }) => processPidAlive(pid)).map(({ name }) => name));
  }
  for (const { name } of roots) if (!running.has(name)) rmSync(join(STUDIO_TEMP_HOME, name), { recursive: true, force: true });
}
