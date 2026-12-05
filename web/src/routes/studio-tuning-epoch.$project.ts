import { createFileRoute } from '@tanstack/react-router';
import { observedProjectEpoch } from '#web/features/review/index.ts';

export const Route = createFileRoute('/studio-tuning-epoch/$project')({
  server: { handlers: { GET: ({ params }) => observedProjectEpoch(params.project) } },
});
