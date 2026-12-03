// workspace-worktree.ts: the work/ of a studio worktree, a worktree of the main checkout's work/ repository. It's
// sparse, everything but projects/ until `studio workspace add` fetches one: most sessions touch one project or none,
// and each file a checkout writes costs macOS's fseventsd memory it never gives back. Git keeps a project it leaves
// out in the index, so commits carry it unchanged, and the gates leave it unchecked.
//
// It gets clones of the main checkout's gitignored, made files beside what it holds (models/workspace-seed-plan.ts),
// each path one clonefile call (clone-file-tree.ts). It needs no node_modules here: the studio's post-checkout hook
// makes work/ before the worktree has any.
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { cloneFileTree } from '#lib/platform/files/engine/clone-file-tree.ts';
import { isolatedGitEnv } from '#lib/platform/git/engine/fixture-git.ts';
import { planWorkspaceProjectSeed, planWorkspaceSeed, type WorkspaceSeedPlan } from '#lib/platform/project/models/workspace-seed-plan.ts';

const git = (cwd: string, args: readonly string[]) => execFileSync('git', args, { cwd, env: isolatedGitEnv(), encoding: 'utf8' });

/** The sparse checkout a new worktree's work/ starts with, git's non-cone patterns: every path but projects' folders. */
const SPARSE_WORKSPACE_PATTERNS = ['/*', '!/projects/*/'];
/** The pattern that brings project `name` into a sparse work/. */
const sparseProjectPattern = (name: string) => `/projects/${name}/`;

/** Whether anything is at `path`, a dangling link included. */
const present = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

/** The repository's main worktree, the checkout its other worktrees were made from: git lists it first. */
function mainWorktreeOf(worktree: string): string {
  const first = git(worktree, ['worktree', 'list', '--porcelain']).split('\n').find((line) => line.startsWith('worktree '));
  if (!first) throw new Error(`git lists no worktree for ${worktree}`);
  return resolve(first.slice('worktree '.length));
}

/** The work/ checkout holding `path`, and the main checkout it was made from. */
function workspaceCheckoutsOf(path: string): { target: string; main: string } {
  const target = resolve(git(path, ['rev-parse', '--show-toplevel']).trim());
  return { target, main: mainWorktreeOf(target) };
}

/** Whether the work/ at `workspace` is a sparse checkout, holding only the projects fetched into it. */
export const isSparseWorkspace = (workspace: string) => git(workspace, ['config', '--type=bool', '--default=false', 'core.sparseCheckout']).trim() === 'true';

const ignoredIn = (main: string) => git(main, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']).split('\0');

function clonePlanned(plan: WorkspaceSeedPlan, main: string, target: string): WorkspaceSeedPlan {
  for (const path of plan.clone) {
    mkdirSync(dirname(join(target, path)), { recursive: true });
    cloneFileTree(join(main, path), join(target, path));
  }
  return plan;
}

/**
 * Seeds the work/ worktree at `worktree` from its repository's main checkout and returns what it did; null when
 * `worktree` is the main checkout itself.
 */
export function seedWorkspaceWorktree(worktree: string): WorkspaceSeedPlan | null {
  const { target, main } = workspaceCheckoutsOf(worktree);
  if (main === target) return null;
  return clonePlanned(planWorkspaceSeed(ignoredIn(main), (path) => present(join(target, path)), isSparseWorkspace(target)), main, target);
}

/**
 * Makes the work/ of `studioWorktree`, a linked worktree of the studio on a branch: a sparse worktree of the main
 * studio checkout's work/ on a branch of the same name, made from work/'s main when it's new, then seeded. Git writes
 * only what the sparse checkout holds. Returns what it cloned.
 */
export function addSparseWorkspaceWorktree(studioWorktree: string): WorkspaceSeedPlan {
  const mainWorkspace = join(dirname(git(studioWorktree, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim()), 'work');
  const branch = git(studioWorktree, ['symbolic-ref', '--short', 'HEAD']).trim();
  const target = join(studioWorktree, 'work');
  const known = spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: mainWorkspace, env: isolatedGitEnv() }).status === 0;
  git(mainWorkspace, ['worktree', 'add', '--quiet', '--no-checkout', ...(known ? [target, branch] : ['-b', branch, target, 'main'])]);
  git(target, ['sparse-checkout', 'set', '--no-cone', ...SPARSE_WORKSPACE_PATTERNS]);
  git(target, ['checkout', '--quiet']);
  return clonePlanned(planWorkspaceSeed(ignoredIn(mainWorkspace), (path) => present(join(target, path)), true), mainWorkspace, target);
}

/** The projects the work/ at `workspace` holds in git, fetched or not. */
export function listWorkspaceProjectsInGit(workspace: string): string[] {
  // A workspace with no commit yet holds none.
  if (spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: workspace, env: isolatedGitEnv() }).status !== 0) return [];
  return git(workspace, ['ls-tree', '-z', '-d', '--name-only', 'HEAD', 'projects/']).split('\0').filter(Boolean).map((path) => path.slice('projects/'.length));
}

/** Brings project `name` into a sparse work/ at `workspace`; a full one holds it already. */
export function includeWorkspaceProject(workspace: string, name: string): void {
  if (isSparseWorkspace(workspace)) git(workspace, ['sparse-checkout', 'add', sparseProjectPattern(name)]);
}

/**
 * Fetches project `name` (as work/ holds it in git) into the work/ at `workspace`: its tracked files, then clones of
 * its made files and of the media of each library item its sources import, read by `libraryItemsOf` (a module's text
 * to the item ids it imports). Returns what it cloned; in the main checkout, which holds everything, nothing.
 */
export function fetchWorkspaceProject(workspace: string, name: string, libraryItemsOf: (source: string) => Iterable<string>): WorkspaceSeedPlan {
  const { target, main } = workspaceCheckoutsOf(workspace);
  includeWorkspaceProject(target, name);
  if (main === target) return { clone: [], skipped: [] };
  const sources = git(target, ['ls-files', '-z', '--', `projects/${name}`]).split('\0').filter((path) => /\.tsx?$/.test(path));
  const items = new Set(sources.flatMap((path) => Array.from(libraryItemsOf(readFileSync(join(target, path), 'utf8')))));
  const plan = planWorkspaceProjectSeed(ignoredIn(main), name, items, (path) => present(join(main, path)), (path) => present(join(target, path)));
  return clonePlanned(plan, main, target);
}
