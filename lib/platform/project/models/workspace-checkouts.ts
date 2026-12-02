// workspace-checkouts.ts: which checkouts of work/ the studio app shows. Agents on tk tickets each work in a work/
// worktree on a `tk/<ticket>` branch, so their renders sit in that checkout's projects/, not main's. The checkouts
// are read from `git worktree list --porcelain -z`; the engine half (engine/workspace-checkouts.ts) runs it.
//
// Negative space: detached worktrees (the frozen-render caches), prunable ones and branches outside `tk/` are left out,
// except the checkout this studio itself runs on, which is always listed so its own server can show it.

/** One worktree as git lists it. */
export type GitWorktreeEntry = { path: string; branch: string | null; detached: boolean; prunable: boolean };

/**
 * A checkout of work/ the app reads projects from. `id` names it in URLs and is stable while its branch lives: `main`,
 * the branch after `tk/` (`vid-257`, `vid-257-unload`), or `home` for the studio's own checkout on another branch.
 * `ticket` is the tk ticket its branch is for, when the name says.
 */
export type WorkspaceCheckout = { id: string; ticket: string | null; branch: string | null; root: string; projectsDir: string; isMain: boolean };

export const MAIN_WORKSPACE_CHECKOUT_ID = 'main';
const HOME_WORKSPACE_CHECKOUT_ID = 'home';
const TK_BRANCH_PREFIX = 'refs/heads/tk/';

/** `git worktree list --porcelain -z`'s records: NUL-ended lines, a record ended by an empty one. */
export function parseGitWorktreeList(output: string): GitWorktreeEntry[] {
  const records: string[][] = [[]];
  for (const line of output.split('\0')) {
    if (line === '') records.push([]);
    else records.at(-1)?.push(line);
  }
  return records.filter((lines) => lines.length > 0).map((lines) => {
    const field = (name: string) => lines.find((line) => line === name || line.startsWith(`${name} `));
    const branch = field('branch')?.slice('branch '.length) ?? null;
    return { path: field('worktree')?.slice('worktree '.length) ?? '', branch, detached: field('detached') !== undefined, prunable: field('prunable') !== undefined };
  });
}

/** `vid-257-unload` → `vid-257`, `p.vid-13-shutter` → `p.vid-13`: the ticket address a tk branch starts with. */
export function workspaceCheckoutTicketOf(id: string): string | null {
  return /^((?:p\.)?[a-z][a-z0-9]*-\d+)(?:-|$)/.exec(id)?.[1] ?? null;
}

const projectsDirOf = (root: string) => `${root}/projects`;

/**
 * The checkouts to show, main first, then tk branches by id. `realOf` maps a path to its real one, so `home` (this
 * studio's own work/, maybe through a symlink) is matched to its entry; it's listed even when nothing else would list it.
 * Git lists the main worktree first.
 */
export function workspaceCheckoutsOf(entries: readonly GitWorktreeEntry[], home: string, realOf: (path: string) => string): WorkspaceCheckout[] {
  const [main, ...rest] = entries;
  if (!main) return [];
  const checkout = (entry: GitWorktreeEntry, id: string, isMain: boolean): WorkspaceCheckout => ({
    id, ticket: isMain ? null : workspaceCheckoutTicketOf(id), branch: entry.branch, root: entry.path, projectsDir: projectsDirOf(entry.path), isMain,
  });
  const tk = rest.filter((e) => !e.detached && !e.prunable && e.branch?.startsWith(TK_BRANCH_PREFIX))
    .map((e) => checkout(e, (e.branch ?? '').slice(TK_BRANCH_PREFIX.length), false))
    .toSorted((a, b) => a.id.localeCompare(b.id));
  const listed = [checkout(main, MAIN_WORKSPACE_CHECKOUT_ID, true), ...tk];
  const realHome = realOf(home);
  if (listed.some((c) => realOf(c.root) === realHome)) return listed;
  const homeEntry = entries.find((e) => realOf(e.path) === realHome) ?? { path: home, branch: null, detached: true, prunable: false };
  return [...listed, checkout(homeEntry, HOME_WORKSPACE_CHECKOUT_ID, false)];
}
