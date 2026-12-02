// project-standing.ts: whether a project ref still names something to show. A worktree's ref outlives the worktree, in
// tk messages and notes; once it's gone the app says so and shows what main kept of it, and never quietly opens
// main's file of the same path, which would be other bytes under the old link.
import { createServerFn } from '@tanstack/react-start';
import { Schema } from 'effect';
import { parseProjectRef } from '#lib/platform/project/models/project-ref.ts';
import {
  homeWorkspaceCheckout, listKeptCopiesFrom, ProjectMediaNotFound, resolveProjectLocation, projectMediaTypeOf, workspaceCheckoutNamed, WorkspaceCheckoutGone,
} from '#web/infrastructure/studio-engine.server.ts';

/** A file main kept from a gone worktree: its path in main's project, its path in the worktree, and when it was kept. */
export type ProjectKeptFile = { path: string; original: string; still: boolean; keptAt: string };

/**
 * `here` while the ref's checkout is live. `gone` once its worktree is removed: its label, the project, what main kept
 * from it (latest first), and `kept`, main's copy of the file the link named when there is one. `readAt` is the
 * moment the kept files' ages count back from.
 */
export type ProjectStanding =
  | { state: 'here' }
  | { state: 'gone'; readAt: string; label: string; project: string; mainHolds: boolean; path: string | null; kept: string | null; keptFiles: ProjectKeptFile[] };

/** Main's folder of `project`, or null when main has no such project. */
function mainProjectDirOf(project: string): string | null {
  try {
    return resolveProjectLocation(homeWorkspaceCheckout().id, project).dir;
  } catch (error) {
    if (error instanceof ProjectMediaNotFound) return null;
    throw error;
  }
}

const ProjectStandingQuery = Schema.Struct({ ref: Schema.String, path: Schema.NullOr(Schema.String), hash: Schema.NullOr(Schema.String) });

export const fetchProjectStanding = createServerFn({ method: 'GET' })
  .validator(Schema.toStandardSchemaV1(ProjectStandingQuery))
  .handler(({ data: { ref, path, hash } }): ProjectStanding => {
    const { checkout, project } = parseProjectRef(ref);
    if (checkout === null) return { state: 'here' };
    try {
      workspaceCheckoutNamed(checkout);
      return { state: 'here' };
    } catch (error) {
      if (!(error instanceof WorkspaceCheckoutGone)) throw error;
    }
    const mainDir = mainProjectDirOf(project);
    const copies = mainDir === null ? [] : listKeptCopiesFrom(mainDir, checkout);
    const ofPath = copies.filter((c) => c.from.path === path);
    const kept = (ofPath.find((c) => c.from.hash === hash) ?? ofPath[0])?.path ?? null;
    const keptFiles = copies.map(({ path: at, from }) => ({ path: at, original: from.path, still: projectMediaTypeOf(at)?.kind === 'still', keptAt: from.keptAt }));
    return { state: 'gone', readAt: new Date().toISOString(), label: checkout, project, mainHolds: mainDir !== null, path, kept, keptFiles };
  });
