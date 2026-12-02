import { createServerFn } from '@tanstack/react-start';
import { Schema } from 'effect';
import { frozenReviewOrigin, homeWorkspaceCheckout, summarizeReviewProjects } from '#web/infrastructure/studio-engine.server.ts';

/** Every project under work/projects/ with its files, decisions, plan and what waits on whom, the most recently active first. */
export const fetchReviewProjectSummaries = createServerFn({ method: 'GET' }).handler(() => summarizeReviewProjects(homeWorkspaceCheckout().id));

/** One project's summary. Throws for a folder that isn't a project. */
export const fetchReviewProjectSummary = createServerFn({ method: 'GET' })
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ project: Schema.String })))
  .handler(({ data }) => summarizeReviewProjects(homeWorkspaceCheckout().id, [data.project])[0]);

/** Only the live plan executes a project's engine code. Artifact playback reads the delivered media. */
export const fetchFrozenReviewOrigin = createServerFn({ method: 'GET' })
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ project: Schema.String })))
  .handler(({ data }) => frozenReviewOrigin(data.project));
