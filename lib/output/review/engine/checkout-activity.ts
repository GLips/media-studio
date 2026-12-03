// checkout-activity.ts: what agents have made in their work/ worktrees that main doesn't hold, for the dashboard. A
// tracked file counts when the worktree's branch changed it since leaving main, so main moving on doesn't read as the
// agent's work. An untracked one (a render in out/) counts when main has no file at its path or other bytes there:
// a worktree is seeded with clones of main's made files (workspace-worktree.ts), so mtime alone would count every clone.
//
// One scan serves every tab: it's held for WORKSPACE_ACTIVITY_TTL_MS. Hashes are cached by mtime (renderFileStamp), so
// a later scan costs a stat per file until one changes.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readRenderProgress } from '#lib/output/render/engine/render-progress.ts';
import { renderFileStamp } from '#lib/output/render/engine/render-snapshot.ts';
import { listWorkspaceCheckouts, readCheckoutBranchChanges, type WorkspaceCheckout } from '#lib/platform/project/engine/workspace-checkouts.ts';
import type { ProjectArtifact } from '../models/review-artifact.ts';
import { listProjectArtifactsIn } from './project-artifacts.ts';
import { readReviewWatchPresence } from './review-watch.ts';

/** A worktree's own file: `new` when main has nothing at its path, `changed` when main holds other bytes there. */
export type CheckoutActivityFile = ProjectArtifact & { change: 'new' | 'changed' };

/**
 * One project in a worktree: `onlyHere` when main has no folder of its name; `files` are those main lacks or holds
 * other bytes of, newest first. `rendering` and `watching` say an agent is at work on it now.
 */
export type CheckoutProjectActivity = {
  project: string; onlyHere: boolean; files: CheckoutActivityFile[]; newest: string | null; rendering: boolean; watching: boolean;
};

/** A worktree's projects with anything main lacks, or an agent at work, the most recently active first. */
export type WorkspaceCheckoutActivity = Pick<WorkspaceCheckout, 'id' | 'branch'> & { projects: CheckoutProjectActivity[] };

/** Every worktree's activity as of `scannedAt` (ISO), most recently active first; main itself is the baseline, never listed. */
export type WorkspaceActivity = { scannedAt: string; checkouts: WorkspaceCheckoutActivity[] };

const WORKSPACE_ACTIVITY_TTL_MS = 15_000;

/** What a worktree's branch changed, as readCheckoutBranchChanges reads it. */
type BranchChanges = ReturnType<typeof readCheckoutBranchChanges>;

/**
 * Whether the file at `path` in the worktree project `project` is the worktree's own: changed on its branch when
 * tracked, else absent from main's project or other bytes than main's.
 */
function isCheckoutOwnFile(changes: BranchChanges, project: string, here: string, main: string | null, path: string): boolean {
  const fromRoot = `projects/${project}/${path}`;
  if (changes.tracked.has(fromRoot)) return changes.changed.has(fromRoot);
  if (main === null) return true;
  const theirs = join(main, ...path.split('/')), ours = join(here, ...path.split('/'));
  if (!existsSync(theirs)) return true;
  if (statSync(theirs).size !== statSync(ours).size) return true;
  return renderFileStamp(theirs).hash !== renderFileStamp(ours).hash;
}

function projectActivityIn(checkout: WorkspaceCheckout, main: WorkspaceCheckout, changes: BranchChanges, project: string): CheckoutProjectActivity | null {
  const here = join(checkout.projectsDir, project), mainDir = join(main.projectsDir, project);
  const onlyHere = !existsSync(mainDir);
  const files = listProjectArtifactsIn(here).filter((f) => isCheckoutOwnFile(changes, project, here, onlyHere ? null : mainDir, f.path))
    // Each artifact is freshly read here, so marking it in place touches nothing anyone else holds.
    .map((f): CheckoutActivityFile => Object.assign(f, { change: !onlyHere && existsSync(join(mainDir, ...f.path.split('/'))) ? 'changed' as const : 'new' as const }));
  const rendering = readRenderProgress(here) !== null, watching = readReviewWatchPresence(here) !== undefined;
  if (!onlyHere && !files.length && !rendering && !watching) return null;
  return { project, onlyHere, files, newest: files[0]?.modified ?? null, rendering, watching };
}

const projectsIn = (checkout: WorkspaceCheckout) => readdirSync(checkout.projectsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name);

const newestActivityOf = (projects: readonly CheckoutProjectActivity[]) => projects.map((p) => p.newest ?? '').toSorted().at(-1) ?? '';

/** The activity of each checkout in `checkouts` against their main one, read now. */
export function scanWorkspaceActivity(checkouts: readonly WorkspaceCheckout[], now: Date): WorkspaceActivity {
  const main = checkouts.find((c) => c.isMain);
  if (!main) return { scannedAt: now.toISOString(), checkouts: [] };
  const active = checkouts.filter((c) => !c.isMain).flatMap((checkout): WorkspaceCheckoutActivity[] => {
    const changes = readCheckoutBranchChanges(checkout, main);
    const projects = projectsIn(checkout).flatMap((p) => projectActivityIn(checkout, main, changes, p) ?? [])
      .toSorted((a, b) => (b.newest ?? '').localeCompare(a.newest ?? '') || a.project.localeCompare(b.project));
    return projects.length ? [{ id: checkout.id, branch: checkout.branch, projects }] : [];
  });
  return { scannedAt: now.toISOString(), checkouts: active.toSorted((a, b) => newestActivityOf(b.projects).localeCompare(newestActivityOf(a.projects))) };
}

let scanned: { at: number; activity: WorkspaceActivity } | undefined;

/** The worktrees' activity, scanned at most once per WORKSPACE_ACTIVITY_TTL_MS whoever asks. */
export function readWorkspaceActivity(): WorkspaceActivity {
  const now = Date.now();
  if (scanned && now - scanned.at < WORKSPACE_ACTIVITY_TTL_MS) return scanned.activity;
  scanned = { at: now, activity: scanWorkspaceActivity(listWorkspaceCheckouts(), new Date(now)) };
  return scanned.activity;
}
