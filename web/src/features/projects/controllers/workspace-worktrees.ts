// workspace-worktrees.ts: agents' worktrees as the app shows them, from the server's activity scan (workspace-activity.ts):
// for the sidebar, Awaiting you and a project's worktree switcher. The server rescans at most every 15 s, so the app
// asks as often and no faster, and a project's own one-second pulse never waits on a scan of every worktree.
import { queryOptions, useQuery } from '@tanstack/react-query';
import { projectRefOf } from '#lib/platform/project/models/project-ref.ts';
import { useProjectFilesUnopened } from './project-seen.ts';
import { fetchWorkspaceActivity, type CheckoutActivityFile, type CheckoutProjectActivity, type WorkspaceActivity } from './workspace-activity.ts';

export type { CheckoutActivityFile } from './workspace-activity.ts';

const WORKSPACE_ACTIVITY_POLL_MS = 15_000;

const workspaceActivityQueryOptions = queryOptions({
  queryKey: ['workspace-activity'],
  queryFn: () => fetchWorkspaceActivity(),
  refetchInterval: WORKSPACE_ACTIVITY_POLL_MS,
  staleTime: WORKSPACE_ACTIVITY_POLL_MS,
});

/** One worktree's part in a project: its label, branch, the ref its page is at, and what it made there. */
export type ProjectWorktree = { label: string; branch: string | null; ref: string; activity: CheckoutProjectActivity };

/** Every worktree with something of `project`'s that main lacks, or an agent at work on it, by label. */
export function projectWorktreesOf(activity: WorkspaceActivity | undefined, project: string): ProjectWorktree[] {
  return (activity?.checkouts ?? []).flatMap((checkout) => checkout.projects.flatMap((p) => (p.project === project
    ? [{ label: checkout.id, branch: checkout.branch, ref: projectRefOf(checkout.id, project), activity: p }]
    : []))).toSorted((a, b) => a.label.localeCompare(b.label));
}

/** The projects only worktrees hold so far, each with the worktrees that do. */
export function worktreeOnlyProjectsOf(activity: WorkspaceActivity | undefined): { project: string; worktrees: ProjectWorktree[] }[] {
  const names = new Set((activity?.checkouts ?? []).flatMap((c) => c.projects.filter((p) => p.onlyHere).map((p) => p.project)));
  return [...names].toSorted().map((project) => ({ project, worktrees: projectWorktreesOf(activity, project).filter((w) => w.activity.onlyHere) }));
}

/** The worktrees' activity, undefined until the first scan answers: nothing waits on it, as a cold scan takes seconds. */
export const useWorkspaceActivity = (): WorkspaceActivity | undefined => useQuery(workspaceActivityQueryOptions).data;

/** A worktree's part in a project with the files of it the reviewer hasn't opened, newest first; never none. */
export type WorktreeAwaiting = ProjectWorktree & { unopened: CheckoutActivityFile[] };

/** What waits on the reviewer in agents' worktrees, by project: each worktree with files they haven't opened. */
export function useWorktreesAwaiting(): Map<string, WorktreeAwaiting[]> {
  const activity = useWorkspaceActivity();
  const worktrees = (activity?.checkouts ?? []).flatMap((checkout) => checkout.projects.map((p): ProjectWorktree =>
    ({ label: checkout.id, branch: checkout.branch, ref: projectRefOf(checkout.id, p.project), activity: p })));
  const unopened = useProjectFilesUnopened(worktrees.map(({ ref, activity: { files } }) => ({ project: ref, files })));
  const byProject = new Map<string, WorktreeAwaiting[]>();
  for (const worktree of worktrees) {
    const files = unopened.get(worktree.ref) ?? [];
    if (files.length > 0) byProject.set(worktree.activity.project, [...(byProject.get(worktree.activity.project) ?? []), { ...worktree, unopened: files }]);
  }
  return byProject;
}
