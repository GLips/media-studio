import { createServerFn } from '@tanstack/react-start';
import { Schema } from 'effect';
import { checkoutReviewOrigin, frozenReviewOrigin, homeWorkspaceCheckout, projectLocationOfRef, summarizeReviewProjects } from '#web/infrastructure/studio-engine.server.ts';

/** Every project in this server's checkout with its files, decisions, plan and what waits on whom, the most recently active first. */
export const fetchReviewProjectSummaries = createServerFn({ method: 'GET' }).handler(() => summarizeReviewProjects(homeWorkspaceCheckout().id));

/**
 * One project's summary, by its ref, which it carries as its `project` so every link from it stays in its checkout.
 * Throws for a folder that isn't a project.
 */
export const fetchReviewProjectSummary = createServerFn({ method: 'GET' })
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ project: Schema.String })))
  .handler(({ data }) => {
    const at = projectLocationOfRef(data.project);
    const [summary] = summarizeReviewProjects(at.checkout, [at.project]);
    return { ...summary, project: data.project };
  });

/**
 * The app that runs this project's live plan, when it isn't this one: a frozen project's pinned engine, or an agent's
 * worktree's own studio, which runs its branch's code. Null for a project this app runs.
 */
export const fetchElsewhereReviewOrigin = createServerFn({ method: 'GET' })
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ project: Schema.String })))
  .handler(async ({ data }) => {
    const at = projectLocationOfRef(data.project);
    if (at.checkout !== homeWorkspaceCheckout().id) return checkoutReviewOrigin(at.checkout);
    return frozenReviewOrigin(at.project);
  });
