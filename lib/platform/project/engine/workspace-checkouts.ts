// workspace-checkouts.ts: the checkouts of work/ on this machine, as models/workspace-checkouts.ts picks them, read
// from git and held for a few seconds, so a dashboard poll doesn't run git each time.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { isolatedGitEnv } from '#lib/platform/git/engine/fixture-git.ts';
import { studioUserCacheDir } from '#lib/platform/temp/engine/studio-user-cache.ts';
import { parseGitWorktreeList, workspaceCheckoutsOf, type WorkspaceCheckout } from '../models/workspace-checkouts.ts';
import { STUDIO_WORKSPACE_DIR } from './studio-project.ts';

export { MAIN_WORKSPACE_CHECKOUT_ID, type WorkspaceCheckout } from '../models/workspace-checkouts.ts';

/** How long a listing stands: long enough to spare git a dashboard's polls, short enough that a new worktree shows soon. */
const WORKSPACE_CHECKOUTS_TTL_MS = 5000;

/** Thrown for a checkout id no live worktree has: its branch landed or its worktree was removed. */
export class WorkspaceCheckoutGone extends Error {
  override readonly name = 'WorkspaceCheckoutGone';
}

const realOrSelf = (path: string) => (existsSync(path) ? realpathSync(path) : path);

let listed: { at: number; checkouts: WorkspaceCheckout[] } | undefined;

/** Main, then every other live worktree by label. None before `studio workspace init`. */
export function listWorkspaceCheckouts(): WorkspaceCheckout[] {
  const now = Date.now();
  if (listed && now - listed.at < WORKSPACE_CHECKOUTS_TTL_MS) return listed.checkouts;
  if (!existsSync(STUDIO_WORKSPACE_DIR)) return [];
  const output = execFileSync('git', ['worktree', 'list', '--porcelain', '-z'], { cwd: STUDIO_WORKSPACE_DIR, env: isolatedGitEnv(), encoding: 'utf8' });
  const checkouts = workspaceCheckoutsOf(parseGitWorktreeList(output), studioUserCacheDir('frozen')).filter((c) => existsSync(c.projectsDir));
  listed = { at: now, checkouts };
  return checkouts;
}

/** The checkout with `id`, or WorkspaceCheckoutGone. */
export function workspaceCheckoutNamed(id: string): WorkspaceCheckout {
  const checkout = listWorkspaceCheckouts().find((c) => c.id === id);
  if (!checkout) throw new WorkspaceCheckoutGone(`no work/ checkout ${id}: its worktree is gone, or its branch landed`);
  return checkout;
}

/** The checkout this studio runs on: the one its own server shows unless asked for another. */
export function homeWorkspaceCheckout(): WorkspaceCheckout {
  const home = realOrSelf(STUDIO_WORKSPACE_DIR);
  const checkout = listWorkspaceCheckouts().find((c) => realOrSelf(c.root) === home);
  if (!checkout) throw new WorkspaceCheckoutGone(`${STUDIO_WORKSPACE_DIR} isn't a work/ checkout: run studio workspace init`);
  return checkout;
}

/** The project folders' names in the checkout `id`, sorted. */
export function listCheckoutProjects(id: string): string[] {
  return readdirSync(workspaceCheckoutNamed(id).projectsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name).toSorted();
}

const nulSeparatedPaths = (output: string) => new Set(output.split('\0').filter(Boolean));

/**
 * What the checkout's own branch changed under projects/, against where it left main's branch, its working tree
 * included: `tracked` is every path git tracks there, `changed` those the branch or its working tree changed. Paths are
 * from the checkout's root. A tracked file main changed since the fork isn't the branch's work, so it isn't `changed`.
 */
export function readCheckoutBranchChanges(checkout: WorkspaceCheckout, main: WorkspaceCheckout): { tracked: Set<string>; changed: Set<string> } {
  const git = (args: readonly string[]) => execFileSync('git', args, { cwd: checkout.root, env: isolatedGitEnv(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const base = git(['merge-base', 'HEAD', main.branch ?? 'HEAD']).trim();
  return { tracked: nulSeparatedPaths(git(['ls-files', '-z', '--', 'projects'])), changed: nulSeparatedPaths(git(['diff', '--name-only', '-z', base, '--', 'projects'])) };
}

/** Main's checkout, where saved copies of a worktree's files go. */
export function mainWorkspaceCheckout(): WorkspaceCheckout {
  const main = listWorkspaceCheckouts().find((c) => c.isMain);
  if (!main) throw new WorkspaceCheckoutGone('no main work/ checkout: run studio workspace init');
  return main;
}
