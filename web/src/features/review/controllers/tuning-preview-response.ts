import { existsSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { createServerOnlyFn } from '@tanstack/react-start';
import { Schema } from 'effect';
import { fileResponse } from '#web/infrastructure/media-response.server.ts';
import { projectLocationOfRef, renderTuningPreview, runInReviewCutQueue, tuningPreviewDirectory } from '#web/infrastructure/studio-engine.server.ts';
import { ReviewTuningKeySchema } from './review-tuning-schema.ts';

const preview = Schema.Struct({ round: ReviewTuningKeySchema, values: Schema.JsonObject, from: Schema.Int, end: Schema.Int });

/** A source-checked draft clip. Its opaque id locates finished media only within this checkout. */
export const respondWithTuningPreview = createServerOnlyFn(async (request: Request, project: string) => {
  const at = projectLocationOfRef(project);
  if (request.method === 'POST') {
    const origin = request.headers.get('origin');
    if (origin && new URL(request.url).origin !== origin) return new Response('Invalid preview origin.', { status: 403 });
    if (!request.headers.get('content-type')?.startsWith('application/json')) return new Response('Expected a JSON preview.', { status: 415 });
    let input;
    try { input = Schema.decodeUnknownSync(preview)(await request.json()); }
    catch { return new Response('Invalid preview request.', { status: 400 }); }
    if (input.round.project !== project) return new Response('Invalid preview project.', { status: 400 });
    try {
      const clip = await runInReviewCutQueue(() => renderTuningPreview(at.dir, input, request.signal));
      return Response.json({ clip });
    } catch (error) {
      return new Response(error instanceof Error ? error.message : String(error), { status: 422 });
    }
  }
  const clip = new URL(request.url).searchParams.get('clip') ?? '';
  if (!/^[a-f0-9]{64}$/.test(clip)) return new Response('Invalid preview clip.', { status: 400 });
  const path = join(tuningPreviewDirectory(at.dir), clip + '.mp4');
  if (!existsSync(path)) return new Response('Draft clip expired.', { status: 410 });
  const now = new Date();
  utimesSync(path, now, now);
  return request.method === 'HEAD' ? new Response(null) : fileResponse(request, path, 'video/mp4');
});
