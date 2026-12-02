// project-pulse.ts: what every screen of the app polls once a second, one poll a project: the review's revision, its
// files with their hashes, the plan's hashes, whether an agent is watching and whether a render is under way. Every
// other query is fetched once per part of it that moved (models/project-pulse.ts), so the screens never disagree.
// Each part costs a stat while nothing changes: hashes are cached by mtime (renderFileStamp), the review file by inode.
//
// Negative space: working matter listProjectArtifactsIn leaves out (dot folders, frame sequences) isn't in `files`.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { listCheckoutProjects } from '#lib/platform/project/engine/workspace-checkouts.ts';
import { readRenderProgress, type RenderProgress } from '#lib/output/render/engine/render-progress.ts';
import { renderFileStamp } from '#lib/output/render/engine/render-snapshot.ts';
import type { ProjectArtifact } from '../models/review-artifact.ts';
import { projectPulseBeatOf, type ProjectPulseFacts } from '../models/project-pulse.ts';
import { listProjectArtifactsIn } from './project-artifacts.ts';
import { resolveProjectLocation, resolveProjectMedia, type ProjectLocation } from './project-media.ts';
import { readReviewFileOrEmpty } from './review-file.ts';
import { readReviewWatchPresence } from './review-watch.ts';

/** A reviewable file as it is on disk now: a new hash is a new render. */
export type ProjectPulseFile = ProjectArtifact & { hash: string };

export type ProjectPulse = Omit<ProjectPulseFacts, 'files'> & {
  /** Newest first, as listProjectArtifactsIn lists them. */
  files: ProjectPulseFile[];
  /** An agent watching (`studio review watch`), and since when; absent when none is. */
  agent?: { since: string };
  /** A render drawing in the project now. */
  rendering?: RenderProgress;
};

/** The files the plan is timed from, by their hashes. */
function planPulseOf(dir: string): ProjectPulse['plan'] {
  const storyboard = join(dir, 'storyboard.ts');
  if (!existsSync(storyboard)) return null;
  const voice = join(dir, 'audio', 'manifest.ts');
  return { storyboard: renderFileStamp(storyboard).hash, voice: existsSync(voice) ? renderFileStamp(voice).hash : null };
}

/** The project's pulse, in its checkout. */
export function readProjectPulse(at: ProjectLocation): ProjectPulse {
  const { dir } = at;
  const agent = readReviewWatchPresence(dir), rendering = readRenderProgress(dir);
  return {
    revision: readReviewFileOrEmpty(dir).revision,
    files: listProjectArtifactsIn(dir).map((artifact): ProjectPulseFile => Object.assign(artifact, { hash: renderFileStamp(resolveProjectMedia(at, artifact.path)).hash })),
    plan: planPulseOf(dir),
    ...(agent && { agent }), ...(rendering && { rendering }),
  };
}

/** One hash over the beat of every project in `checkout`: what the dashboard and quick-open key its summaries on. */
export function readStudioPulseBeat(checkout: string): string {
  const beats = listCheckoutProjects(checkout).map((project) => `${project}=${projectPulseBeatOf(readProjectPulse(resolveProjectLocation(checkout, project)))}`);
  return createHash('sha256').update(beats.join('\n')).digest('hex').slice(0, 10);
}
