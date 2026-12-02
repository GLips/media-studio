// review-dashboard.ts: every project as the studio's front page, a project's page and quick-open show it, read off
// disk: its files with a picture of each, its review (review/review.json) and when its plan last changed. What waits on whom is
// worked out in models/review-dashboard.ts.
import { existsSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { loadRenderSnapshot, renderFileStamp } from '#lib/output/render/engine/render-snapshot.ts';
import { listCheckoutProjects } from '#lib/platform/project/engine/workspace-checkouts.ts';
import type { ProjectArtifact } from '../models/review-artifact.ts';
import { summarizeReviewProject, type ReviewProjectFacts, type ReviewProjectSummary, type ReviewProjectThumbnail } from '../models/review-dashboard.ts';
import { listProjectArtifactsIn } from './project-artifacts.ts';
import { resolveProjectLocation, resolveProjectMedia, type ProjectLocation } from './project-media.ts';
import { applyReviewOps, readReviewFile, reviewFilePathOf } from './review-file.ts';

export type { ReviewProjectSummary } from '../models/review-dashboard.ts';

/**
 * Without a snapshot to say its length and fps, a video's picture is taken a second in, past a fade from black; a
 * slice shorter than that shows no picture.
 */
const THUMBNAIL_FALLBACK = { frame: 30, fps: 30 };

/** A video's middle frame, by its snapshot. Its hash pins the cut to these bytes; it's hashed once per mtime. */
function thumbnailOf(project: ProjectLocation, artifact: ProjectArtifact): ReviewProjectThumbnail {
  if (artifact.kind === 'still' || artifact.kind === 'audio') return { kind: artifact.kind, path: artifact.path };
  const media = resolveProjectMedia(project, artifact.path);
  const loaded = loadRenderSnapshot(media);
  const at = loaded.kind === 'snapshot'
    ? { frame: Math.floor((loaded.snapshot.frames.end - loaded.snapshot.frames.from) / 2), fps: loaded.snapshot.timeline.fps }
    : THUMBNAIL_FALLBACK;
  return { kind: 'video', path: artifact.path, hash: renderFileStamp(media).hash, ...at };
}

function planFactsOf(dir: string): ReviewProjectFacts['plan'] {
  const file = join(dir, 'storyboard.ts');
  return existsSync(file) ? { modified: statSync(file).mtime.toISOString() } : null;
}

function summarizeOnDisk(at: ProjectLocation): ReviewProjectSummary {
  const { dir, project } = at, reviewFile = reviewFilePathOf(dir);
  const files = listProjectArtifactsIn(dir).map((artifact) => ({ artifact, thumbnail: thumbnailOf(at, artifact) }));
  return summarizeReviewProject({
    project, files, review: readReviewFile(dir),
    plan: planFactsOf(dir),
    reviewedAt: existsSync(reviewFile) ? statSync(reviewFile).mtime.toISOString() : null,
  });
}

/**
 * The summaries of the named projects in the checkout `checkout` (every project it holds by default), the most
 * recently active first. The first call hashes each video once; later calls cost a stat per file until one changes.
 */
export function summarizeReviewProjects(checkout: string, projects: readonly string[] = listCheckoutProjects(checkout)): ReviewProjectSummary[] {
  return projects.map((project) => summarizeOnDisk(resolveProjectLocation(checkout, project)))
    .toSorted((a, b) => (b.activeAt ?? '').localeCompare(a.activeAt ?? '') || a.project.localeCompare(b.project));
}

/**
 * Hands the project's plan over for review (`studio review open --plan`): from now its unsigned scenes wait on the
 * reviewer. Returns the review's revision. Throws for a project with no storyboard.ts, which has no plan to hand over.
 */
export function handOverReviewPlan(projectDir: string): number {
  if (planFactsOf(projectDir) === null) throw new Error(`${basename(projectDir)} has no storyboard.ts: there's no plan to hand over`);
  const applied = applyReviewOps(projectDir, [{ op: 'plan.handover' }], 'agent');
  // A handover edits no thread, so nothing it reads can have changed under it.
  if ('conflict' in applied) throw new Error(`${basename(projectDir)}'s plan handover conflicted: run it again`);
  return applied.file.revision;
}
