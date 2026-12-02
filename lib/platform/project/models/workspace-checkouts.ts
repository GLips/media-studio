// workspace-checkouts.ts: which checkouts of work/ the studio app shows. Agents work in work/ worktrees of their own,
// so their renders sit in that checkout's projects/, not main's. The checkouts are read from
// `git worktree list --porcelain -z`; the engine half (engine/workspace-checkouts.ts) runs it.
//
// Negative space: the frozen-render caches (worktrees under the studio's frozen cache) and prunable worktrees are left
// out. Nothing here names a ticket: a branch's name needn't be one.

/** One worktree as git lists it. */
export type GitWorktreeEntry = { path: string; branch: string | null; detached: boolean; prunable: boolean };

/**
 * A checkout of work/ the app reads projects from. `id` is its label, which names it in URLs and on screen and stands
 * while it lives: `main`, its branch with `tk/` dropped (`vid-257`, `codex/model-charcoal`), or, detached, its studio
 * worktree's folder (`codex-glass-sheet`).
 */
export type WorkspaceCheckout = { id: string; branch: string | null; root: string; projectsDir: string; isMain: boolean };

export const MAIN_WORKSPACE_CHECKOUT_ID = 'main';

/** `git worktree list --porcelain -z`'s records: NUL-ended lines, a record ended by an empty one. */
export function parseGitWorktreeList(output: string): GitWorktreeEntry[] {
  const records: string[][] = [[]];
  for (const line of output.split('\0')) {
    if (line === '') records.push([]);
    else records.at(-1)?.push(line);
  }
  return records.filter((lines) => lines.length > 0).map((lines) => {
    const field = (name: string) => lines.find((line) => line === name || line.startsWith(`${name} `));
    // Git names the ref whole; a branch reads, and checks out, by its short name.
    const branch = field('branch')?.slice('branch '.length).replace(/^refs\/heads\//, '') ?? null;
    return { path: field('worktree')?.slice('worktree '.length) ?? '', branch, detached: field('detached') !== undefined, prunable: field('prunable') !== undefined };
  });
}

const checkoutOf = (entry: GitWorktreeEntry, id: string, isMain: boolean): WorkspaceCheckout => ({
  id, branch: entry.branch, root: entry.path, projectsDir: `${entry.path}/projects`, isMain,
});

const parentFolderOf = (path: string) => path.split('/').filter(Boolean).at(-2) ?? path;

/** `tk/vid-257` → `vid-257`, `codex/x` → `codex/x`; a detached worktree by its studio's folder. */
function workspaceCheckoutLabelOf(entry: GitWorktreeEntry): string {
  if (entry.branch === null) return parentFolderOf(entry.path);
  return entry.branch.replace(/^tk\//, '');
}

/**
 * The checkouts to show, main first (git lists it first), then the rest by label. A label two share gets `-2`, `-3`
 * on the later ones by path, so every id stays unique. `frozenRoot` is the frozen-render cache's folder.
 */
export function workspaceCheckoutsOf(entries: readonly GitWorktreeEntry[], frozenRoot: string): WorkspaceCheckout[] {
  const [main, ...rest] = entries;
  if (!main) return [];
  const taken = new Set([MAIN_WORKSPACE_CHECKOUT_ID]);
  const others = rest.filter((e) => !e.prunable && !e.path.startsWith(`${frozenRoot}/`)).toSorted((a, b) => a.path.localeCompare(b.path)).map((e) => {
    const label = workspaceCheckoutLabelOf(e);
    let id = label;
    for (let n = 2; taken.has(id); n++) id = `${label}-${n}`;
    taken.add(id);
    return checkoutOf(e, id, false);
  });
  return [checkoutOf(main, MAIN_WORKSPACE_CHECKOUT_ID, true), ...others.toSorted((a, b) => a.id.localeCompare(b.id))];
}
