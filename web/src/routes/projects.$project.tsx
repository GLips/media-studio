import { createFileRoute, notFound, redirect } from '@tanstack/react-router';
import { parseProjectRef } from '#lib/platform/project/models/project-ref.ts';
import { fetchProjectStanding, ProjectGonePage, type ProjectStanding } from '#web/features/projects/index.ts';
import { RouteNotFoundPage } from '#web/shared/ui/route-not-found-page.tsx';

/** The file a project URL names, `out/f24.png` from `/projects/<ref>/artifacts/out/f24.png`; null for any other page. */
function projectUrlFileOf(pathname: string): string | null {
  const [, , , place, ...path] = pathname.split('/');
  return place === 'artifacts' && path.length > 0 ? path.map(decodeURIComponent).join('/') : null;
}

const isGoneStanding = (data: unknown): data is Extract<ProjectStanding, { state: 'gone' }> =>
  typeof data === 'object' && data !== null && 'state' in data && data.state === 'gone';

/**
 * Every page of a project. A worktree's ref outlives its worktree, in tk messages and notes: once it's gone, a link to
 * a file main kept opens main's copy, and any other link says the worktree is gone and shows what main kept.
 */
export const Route = createFileRoute('/projects/$project')({
  beforeLoad: async ({ params, location }) => {
    if (parseProjectRef(params.project).checkout === null) return;
    const path = projectUrlFileOf(location.pathname);
    const hash = new URLSearchParams(location.searchStr).get('r');
    const standing = await fetchProjectStanding({ data: { ref: params.project, path, hash } });
    if (standing.state === 'here') return;
    if (standing.kept !== null) throw redirect({ to: '/projects/$project/artifacts/$', params: { project: standing.project, _splat: standing.kept }, search: true, replace: true });
    throw notFound({ data: standing });
  },
  // A child's own notFound (a decision that never was) has no standing, and reads as any other.
  notFoundComponent: ({ data }) => (isGoneStanding(data) ? <ProjectGonePage standing={data} /> : <RouteNotFoundPage />),
});
