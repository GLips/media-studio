import { observeTuningGeneration } from './tuning-generation.server.ts';
import { createServerFn } from '@tanstack/react-start';
import { Schema } from 'effect';
import { drawTuningFrame, projectLocationOfRef } from '#web/infrastructure/studio-engine.server.ts';
import { tuningFrameJobs } from './tuning-frame-jobs.server.ts';

import { ReviewTuningKeySchema } from './review-tuning-schema.ts';

const input = Schema.Struct({
  round: ReviewTuningKeySchema,
  values: Schema.JsonObject, frame: Schema.Int,
});

export const requestFrameFn = createServerFn({ method: 'POST' }).validator(Schema.toStandardSchemaV1(input))
  .handler(({ data }) => {
    const at = projectLocationOfRef(data.round.project);
    observeTuningGeneration(at);
    return tuningFrameJobs.requestFrame(at.dir, data, drawTuningFrame);
  });

export const frameJobFn = createServerFn({ method: 'GET' }).validator(Schema.toStandardSchemaV1(Schema.String))
  .handler(({ data }) => {
    const job = tuningFrameJobs.frameJob(data);
    observeTuningGeneration(projectLocationOfRef(job.request.round.project));
    return tuningFrameJobs.frameJob(data);
  });

export const lastCheckedFrameFn = createServerFn({ method: 'GET' }).validator(Schema.toStandardSchemaV1(ReviewTuningKeySchema))
  .handler(({ data }) => {
    const at = projectLocationOfRef(data.project);
    observeTuningGeneration(at);
    return tuningFrameJobs.lastChecked(at.dir, data);
  });
