import { createFileRoute, redirect } from '@tanstack/react-router';
import { parseProjectRef } from '#lib/platform/project/models/project-ref.ts';
import { fetchElsewhereReviewOrigin, projectPulseQueryOptions } from '#web/features/projects/index.ts';
import { PlanScreen, planSearchValidator } from '#web/features/plan/index.ts';

/** A project's plan, its storyboard.ts timed and reviewed before anything renders: `/projects/<project>/plan?scene=label`. */
export const Route = createFileRoute('/projects/$project/plan')({
  validateSearch: planSearchValidator,
  beforeLoad: async ({ params, location, preload }) => {
    if (preload) return;
    // A frozen project's plan, or a worktree's, runs in the app of the code it was written against, which names the
    // project by its folder alone.
    const origin = await fetchElsewhereReviewOrigin({ data: { project: params.project } });
    const { project } = parseProjectRef(params.project);
    if (origin) throw redirect({ href: `${origin}/projects/${encodeURIComponent(project)}/plan${location.searchStr}`, reloadDocument: true });
  },
  loader: ({ context, params }) => context.queryClient.ensureQueryData(projectPulseQueryOptions(params.project)),
  component: PlanRoute,
});

function PlanRoute() {
  const { project } = Route.useParams();
  // Keyed by project: another project's plan starts on a fresh clock, draft and focus.
  return <PlanScreen key={project} project={project} />;
}
