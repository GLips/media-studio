// workspace-seed-plan.ts: which of the main workspace checkout's gitignored paths a new work/ worktree gets a clone of.
// Tracked code imports made files git never carries (a capture's index.ts and its PNGs, a music fit, a voice
// manifest, imported brush packs), so a fresh worktree fails the typecheck, lint and tests its gate runs until it has
// them. The plan is pure; lib/platform/project/engine/workspace-worktree.ts lists the paths and clones them.

/**
 * Ignored names a worktree is better without, wherever they sit: render outputs and gate candidates (made fresh by
 * whoever renders, and large), and tool caches that pin the path they were made at (a Python venv) or are only junk.
 */
const WORKSPACE_SEED_LEFT_OUT: Readonly<Record<string, string>> = {
  'out': 'a render output',
  'candidates': 'a render output',
  '.agent_cache': 'a tool cache',
  '.venv': 'a tool cache',
  '__pycache__': 'a tool cache',
  '.DS_Store': 'a tool cache',
};

export type WorkspaceSeedPlan = {
  /** Paths relative to work/, without a trailing slash, to clone from the main checkout. */
  clone: string[];
  skipped: { path: string; reason: string }[];
};

/**
 * Paths a sparse worktree's seed leaves out, by where they sit in work/: what only a project uses, so it comes with
 * that project (planWorkspaceProjectSeed). A full worktree holds every project, so it gets them.
 */
const WORKSPACE_SEED_FETCHED_WITH_PROJECT: Readonly<Record<string, string>> = {
  'library/media': 'the library\'s media, which comes with the project using it',
};

/**
 * What a new worktree gets, from `ignored` (git's --others --ignored --directory listing of the main checkout, a
 * folder ending in /), `exists` (whether a path relative to work/ is in the new worktree) and `sparse`. A path is cloned only
 * beside what the worktree holds, so a project it hasn't fetched (or the main checkout never committed) isn't
 * half-made in it.
 */
export function planWorkspaceSeed(ignored: readonly string[], exists: (path: string) => boolean, sparse: boolean): WorkspaceSeedPlan {
  const paths = ignored.map((entry) => entry.replace(/\/$/, ''));
  const fetchedWithProject = (path: string) => (sparse && Object.hasOwn(WORKSPACE_SEED_FETCHED_WITH_PROJECT, path) ? WORKSPACE_SEED_FETCHED_WITH_PROJECT[path] : undefined);
  const plan = planClones(paths.filter((path) => !fetchedWithProject(path)), exists);
  const setAside = paths.flatMap((path) => { const reason = fetchedWithProject(path); return reason ? [{ path, reason }] : []; });
  return { clone: plan.clone, skipped: [...plan.skipped, ...setAside].toSorted((a, b) => a.path.localeCompare(b.path)) };
}

/**
 * What fetching `project` brings beside its tracked files: its made files from `ignored` (listed as for
 * planWorkspaceSeed), and the media of each library item in `libraryItems` that `mainHasMedia` says the main checkout
 * keeps in work/ (a media folder set elsewhere, on a drive, is read in place).
 */
export function planWorkspaceProjectSeed(
  ignored: readonly string[], project: string, libraryItems: Iterable<string>, mainHasMedia: (path: string) => boolean, exists: (path: string) => boolean,
): WorkspaceSeedPlan {
  const own = ignored.filter((entry) => entry.startsWith(`projects/${project}/`));
  const media = Array.from(libraryItems, (id) => `library/media/${id}`).filter(mainHasMedia);
  // A worktree's seed leaves the media folder out; the clone of an item's media makes it.
  return planClones([...own, ...media], (path) => path === 'library/media' || exists(path));
}

/** The clones `entries` make in the worktree `exists` reads, each path one clone. */
function planClones(entries: readonly string[], exists: (path: string) => boolean): WorkspaceSeedPlan {
  const paths = [...new Set(entries.map((entry) => entry.replace(/\/$/, '')).filter(Boolean))].toSorted();
  const plan: WorkspaceSeedPlan = { clone: [], skipped: [] };
  for (const path of paths) {
    const segments = path.split('/');
    const leftOut = segments.find((segment) => segment in WORKSPACE_SEED_LEFT_OUT);
    // An ancestor already cloned or left out carries everything under it.
    if (plan.clone.some((done) => path.startsWith(`${done}/`))) continue;
    if (leftOut) {
      if (segments.at(-1) === leftOut) plan.skipped.push({ path, reason: WORKSPACE_SEED_LEFT_OUT[leftOut] });
      continue;
    }
    const parent = segments.slice(0, -1).join('/');
    if (exists(path)) plan.skipped.push({ path, reason: 'already there' });
    else if (parent && !exists(parent)) plan.skipped.push({ path, reason: 'its folder isn\'t in this checkout' });
    else plan.clone.push(path);
  }
  return plan;
}
