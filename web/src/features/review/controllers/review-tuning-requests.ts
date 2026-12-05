import { createServerFn } from '@tanstack/react-start';
import { Schema } from 'effect';
import { projectLocationOfRef, projectTuningReview } from '#web/infrastructure/studio-engine.server.ts';
import { ReviewTuningNoteSchema } from './review-op-schema.ts';
import { ReviewTuningKeySchema, ReviewTuningWriteSchema } from './review-tuning-schema.ts';

export const readFn = createServerFn({ method: 'GET' }).validator(Schema.toStandardSchemaV1(ReviewTuningKeySchema))
  .handler(({ data }) => projectTuningReview(projectLocationOfRef(data.project), { kind: 'read', round: data }));
export const writeFn = createServerFn({ method: 'POST' }).validator(Schema.toStandardSchemaV1(ReviewTuningWriteSchema))
  .handler(({ data }) => projectTuningReview(projectLocationOfRef(data.round.project), { kind: 'write', op: data }));
export const addNoteFn = createServerFn({ method: 'POST' }).validator(Schema.toStandardSchemaV1(ReviewTuningNoteSchema))
  .handler(({ data }) => projectTuningReview(projectLocationOfRef(data.context.snapshot.round.project), { kind: 'note', op: data }));
