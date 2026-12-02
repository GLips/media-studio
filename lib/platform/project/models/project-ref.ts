// project-ref.ts: a project as the studio app names it in URLs, query keys and seen-state: its folder alone for a
// project in the checkout the server runs on, or `<checkout>:<folder>` for one in another checkout of work/ (an
// agent's worktree, workspace-checkouts.ts). One string names both, so every route, cache key and request that
// carries a project carries its checkout too, and a worktree's file can never be read as the same path in main.
//
// Git refuses `:` in a branch name, so a checkout's id never holds one, and the first `:` always ends it.

/** A project's name in the app: `2026-11-clapper-sitcom`, or `vid-257:2026-11-clapper-sitcom` in another checkout. */
export type ProjectRef = string;

/** A project named by its checkout (null for the server's own) and its folder. */
export type ProjectRefParts = { readonly checkout: string | null; readonly project: string };

const PROJECT_REF_CHECKOUT_END = ':';

/** The ref for `project` in `checkout`; the folder alone when `checkout` is null. */
export const projectRefOf = (checkout: string | null, project: string): ProjectRef =>
  (checkout === null ? project : `${checkout}${PROJECT_REF_CHECKOUT_END}${project}`);

/** A ref's checkout (null for the server's own) and folder. */
export function parseProjectRef(ref: ProjectRef): ProjectRefParts {
  const end = ref.indexOf(PROJECT_REF_CHECKOUT_END);
  return end === -1 ? { checkout: null, project: ref } : { checkout: ref.slice(0, end), project: ref.slice(end + 1) };
}
