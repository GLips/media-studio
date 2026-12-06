import { createFileRoute } from '@tanstack/react-router';
import { respondWithTuningPreview } from '#web/features/review/index.ts';

export const Route = createFileRoute('/studio-tuning-preview/$project')({
  server: { handlers: {
    GET: ({ request, params }) => respondWithTuningPreview(request, params.project),
    HEAD: ({ request, params }) => respondWithTuningPreview(request, params.project),
    POST: ({ request, params }) => respondWithTuningPreview(request, params.project),
  } },
});
