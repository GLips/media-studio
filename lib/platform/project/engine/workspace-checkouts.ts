// workspace-checkouts.ts: the checkouts of work/ on this machine, as models/workspace-checkouts.ts picks them, read
// from git and held for a few seconds, so a dashboard poll doesn't run git each time.
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { isolatedGitEnv } from '#lib/platform/git/engine/fixture-git.ts';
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

/** Main, then each live tk worktree, then this studio's own checkout if neither. None before `studio workspace init`. */
export function listWorkspaceCheckouts(): WorkspaceCheckout[] {
  const now = Date.now();
  if (listed && now - listed.at < WORKSPACE_CHECKOUTS_TTL_MS) return listed.checkouts;
  if (!existsSync(STUDIO_WORKSPACE_DIR)) return [];
  const output = execFileSync('git', ['worktree', 'list', '--porcelain', '-z'], { cwd: STUDIO_WORKSPACE_DIR, env: isolatedGitEnv(), encoding: 'utf8' });
  const checkouts = workspaceCheckoutsOf(parseGitWorktreeList(output), STUDIO_WORKSPACE_DIR, realOrSelf).filter((c) => existsSync(c.projectsDir));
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

/** Main's checkout, where saved copies of a worktree's files go. */
export function mainWorkspaceCheckout(): WorkspaceCheckout {
  const main = listWorkspaceCheckouts().find((c) => c.isMain);
  if (!main) throw new WorkspaceCheckoutGone('no main work/ checkout: run studio workspace init');
  return main;
}
