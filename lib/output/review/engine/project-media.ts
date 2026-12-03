// project-media.ts: which files of a project the studio app may hand to a browser, and what they are. A project is a
// folder directly under one work/ checkout's projects/ (main's, or an agent's worktree, workspace-checkouts.ts), named
// by both; a file in it is named by its path inside the project, and only a media file whose real path stays inside
// that project folder is ever served, so neither `..` nor a symlink reaches code or secrets.
//
// Negative space: nothing outside a checkout's projects/ is served, so a file outside a project can't be reviewed.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { homeWorkspaceCheckout, workspaceCheckoutNamed } from '#lib/platform/project/engine/workspace-checkouts.ts';

export type ProjectMediaKind = 'video' | 'still' | 'audio' | 'captions';

export const PROJECT_MEDIA_TYPES: Readonly<Record<string, { type: string; kind: ProjectMediaKind }>> = {
  '.mp4': { type: 'video/mp4', kind: 'video' }, '.webm': { type: 'video/webm', kind: 'video' }, '.mov': { type: 'video/quicktime', kind: 'video' },
  '.png': { type: 'image/png', kind: 'still' }, '.jpg': { type: 'image/jpeg', kind: 'still' }, '.jpeg': { type: 'image/jpeg', kind: 'still' },
  '.webp': { type: 'image/webp', kind: 'still' }, '.svg': { type: 'image/svg+xml', kind: 'still' },
  '.mp3': { type: 'audio/mpeg', kind: 'audio' }, '.wav': { type: 'audio/wav', kind: 'audio' }, '.m4a': { type: 'audio/mp4', kind: 'audio' },
  '.flac': { type: 'audio/flac', kind: 'audio' }, '.srt': { type: 'application/x-subrip', kind: 'captions' },
};

export const projectMediaTypeOf = (file: string) => PROJECT_MEDIA_TYPES[extname(file).toLowerCase()];

/** Thrown for a project or file a request names that isn't one the app serves: the web layer answers 404. */
export class ProjectMediaNotFound extends Error {}

/** Thrown for a pinned version of a file once no copy of those bytes is kept: the web layer answers 410. */
export class ProjectMediaGone extends ProjectMediaNotFound {}

/**
 * A project in one checkout of work/: the checkout's id (`main`, `vid-257`), the project's folder name, and its real
 * folder, checked to stand directly in that checkout's projects/. Every engine read and write of a project takes one.
 */
export type ProjectLocation = { readonly checkout: string; readonly project: string; readonly dir: string };

/**
 * The project named `project` in the checkout `checkout`, by exact name, never a path or a fuzzy match. A checkout
 * that's gone throws WorkspaceCheckoutGone; a project it doesn't hold, ProjectMediaNotFound.
 */
export function resolveProjectLocation(checkout: string, project: string): ProjectLocation {
  const { projectsDir } = workspaceCheckoutNamed(checkout);
  const dir = join(projectsDir, project);
  if (!project || project.includes('/') || project.includes('\\') || project.startsWith('.') || !existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new ProjectMediaNotFound(`no project named ${project} in work/ checkout ${checkout}`);
  }
  const real = realpathSync(dir);
  if (real !== join(realpathSync(projectsDir), project)) throw new ProjectMediaNotFound(`${project} isn't a folder of checkout ${checkout}'s projects/`);
  return { checkout, project, dir: real };
}

/** The project named `project` in the checkout this studio runs on: what the CLI means by a project. */
export const homeProjectLocation = (project: string): ProjectLocation => resolveProjectLocation(homeWorkspaceCheckout().id, project);

/** The absolute path of a media file inside a project, refused unless its real path stays in the project's folder. */
export function resolveProjectMedia(at: ProjectLocation, path: string): string {
  const file = join(at.dir, ...path.split('/'));
  if (!projectMediaTypeOf(file) || !existsSync(file)) throw new ProjectMediaNotFound(`${at.project} has no media file ${path}`);
  const real = realpathSync(file);
  if (!real.startsWith(at.dir + sep) || !statSync(real).isFile()) throw new ProjectMediaNotFound(`${path} isn't a file inside ${at.project}`);
  return real;
}

/** A file's path inside its project, `/`-separated, as routes and notes name it. */
export const projectPathOf = (projectDir: string, file: string) => relative(projectDir, file).split(sep).join('/');
