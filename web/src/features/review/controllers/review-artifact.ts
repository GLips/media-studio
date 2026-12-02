import { createServerFn } from '@tanstack/react-start';
import { Schema } from 'effect';
import { projectLocationOfRef, readReviewArtifact, readReviewSplices } from '#web/infrastructure/studio-engine.server.ts';
import { ReviewArtifactVersionRef } from './review-op-schema.ts';

export const fetchReviewArtifact = createServerFn({ method: 'GET' })
  .validator(Schema.toStandardSchemaV1(ReviewArtifactVersionRef))
  // The engine names the project by its folder; the app names it by its ref, which carries the worktree, and every
  // media, peaks and pulse URL the screen builds starts from this field.
  .handler(({ data }) => ({ ...readReviewArtifact(projectLocationOfRef(data.project), data.path, data.render), project: data.project }));

/** The reply slices for the cut at `path` with `hash`, each with whether it's laid in; none unless it's the file now. */
export const fetchReviewSplices = createServerFn({ method: 'GET' })
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ project: Schema.String, path: Schema.String, hash: Schema.String })))
  .handler(({ data }) => readReviewSplices(projectLocationOfRef(data.project), { path: data.path, hash: data.hash }));
