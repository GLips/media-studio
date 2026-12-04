// studio-project.ts: where the studio lives, and which project a command-line argument means.
//
// The `studio` CLI runs from any directory, so everything that reads or writes studio files goes through
// STUDIO_ROOT rather than the working directory.
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ProjectDeclaration } from '../models/capability.ts';
import { isSparseWorkspace, listWorkspaceProjectsInGit } from './workspace-worktree.ts';

export const STUDIO_ROOT = resolve(import.meta.dirname, '../../../..');
/**
 * Your own work: projects, brand kits, paint kits and hosts.json, in a git repository of its own that the studio's repository
 * ignores (lib/platform/project/engine/studio-workspace.ts). A fresh clone has none until `studio workspace init`.
 */
export const STUDIO_WORKSPACE_DIR = join(STUDIO_ROOT, 'work');
export const STUDIO_PROJECTS_DIR = join(STUDIO_WORKSPACE_DIR, 'projects');
export const STUDIO_BRANDS_DIR = join(STUDIO_WORKSPACE_DIR, 'brands');
export const STUDIO_PAINT_KITS_DIR = join(STUDIO_WORKSPACE_DIR, 'paint-kits');

/** The project folders' names; none in a workspace with no projects yet. */
export function listStudioProjects(): string[] {
  if (!existsSync(STUDIO_PROJECTS_DIR)) return [];
  return readdirSync(STUDIO_PROJECTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).toSorted();
}

/**
 * The projects among `names` that `arg` names, tried in order: by full name, by slug (the name after the `yyyy-mm-`
 * prefix), then every name holding it. One is a match; none or several, not.
 */
export function studioProjectNamesMatching(arg: string, names: readonly string[]): string[] {
  if (names.includes(arg)) return [arg];
  const bySlug = names.filter((n) => n.replace(/^\d{4}-\d{2}-/, '') === arg);
  return bySlug.length === 1 ? bySlug : names.filter((n) => n.includes(arg));
}

/** The projects work/ holds in git that this checkout's sparse work/ hasn't fetched; none in a full one. */
function unfetchedStudioProjects(): string[] {
  if (!existsSync(join(STUDIO_WORKSPACE_DIR, '.git')) || !isSparseWorkspace(STUDIO_WORKSPACE_DIR)) return [];
  const here = new Set(listStudioProjects());
  return listWorkspaceProjectsInGit(STUDIO_WORKSPACE_DIR).filter((name) => !here.has(name));
}

/**
 * The absolute directory a project argument names: a folder in work/projects/ as studioProjectNamesMatching finds it,
 * else a path from the working directory. One this checkout's work/ hasn't fetched is refused, naming the command that
 * fetches it.
 */
export function resolveStudioProject(arg: string): string {
  const names = listStudioProjects();
  const matches = studioProjectNamesMatching(arg, names);
  if (matches.length === 1) return join(STUDIO_PROJECTS_DIR, matches[0]);
  const path = resolve(arg);
  if (existsSync(path) && statSync(path).isDirectory()) return path;
  const listed = (list: string[]) => list.map((n) => `\n  ${n}`).join('');
  if (matches.length) throw new Error(`"${arg}" matches more than one project:${listed(matches)}`);
  const unfetched = studioProjectNamesMatching(arg, unfetchedStudioProjects());
  if (unfetched.length === 1) throw new Error(`${unfetched[0]} isn't in this checkout's work/: \`studio workspace add ${unfetched[0]}\` fetches it`);
  if (unfetched.length) throw new Error(`"${arg}" matches projects this checkout's work/ hasn't fetched:${listed(unfetched)}\n\`studio workspace add <project>\` fetches one`);
  throw new Error(`no project matches "${arg}", and it isn't a folder. ${names.length ? `The projects are:${listed(names)}` : 'There are no projects in work/projects/ yet: `studio new` starts one'}`);
}

/** Like resolveStudioProject, but the project must have `file` (e.g. video.tsx) to be of use to the command. */
export function resolveStudioProjectWith(arg: string, file: string): string {
  const dir = resolveStudioProject(arg);
  if (!existsSync(join(dir, file))) throw new Error(`${basename(dir)} has no ${file}`);
  return dir;
}

/**
 * What the project's project.ts declares (its capability, which check:arch holds to what it binds, its shared modules
 * and kits), or undefined for an older project with none.
 */
export async function readProjectDeclaration(project: string): Promise<ProjectDeclaration | undefined> {
  const file = join(project, 'project.ts');
  if (!existsSync(file)) return undefined;
  // SAFETY: check:arch's capability-match refuses a project.ts that default-exports no ProjectDeclaration.
  return ((await import(/* @vite-ignore */ pathToFileURL(file).href)) as { default: ProjectDeclaration }).default;
}

/**
 * The project folder `file` lies in, work/projects/<p>/ as the studio lays projects out; null for a file outside one.
 * `file` may be one yet to be written. Both sides real, so a symlinked working directory, or a worktree whose work/
 * links into another checkout, still finds it.
 */
export function studioProjectOfFile(file: string): string | null {
  if (!existsSync(STUDIO_PROJECTS_DIR)) return null;
  const [project, ...within] = relative(realpathSync(STUDIO_PROJECTS_DIR), realOfPath(file)).split(sep);
  return within.length && project !== '..' && !isAbsolute(project) ? join(STUDIO_PROJECTS_DIR, project) : null;
}

/** `path` with its nearest existing ancestor made real, the rest as given. */
function realOfPath(path: string): string {
  const absolute = resolve(path);
  if (existsSync(absolute)) return realpathSync(absolute);
  const parent = dirname(absolute);
  return parent === absolute ? absolute : join(realOfPath(parent), basename(absolute));
}

/** The folders a project's scenes live in, each a file per scene with its helpers in a folder of its name. */
const PROJECT_SCENE_DIRS = ['scenes', 'bars'];

/**
 * Scene `id`'s own file in `project`, as a path inside it (`scenes/hook.tsx`, `bars/04-ink.tsx`: a bar's file may
 * carry its place in the reel), or null when neither folder has one.
 */
export function projectSceneSourceFile(project: string, id: string): string | null {
  for (const dir of PROJECT_SCENE_DIRS) {
    if (!existsSync(join(project, dir))) continue;
    const name = readdirSync(join(project, dir)).find((file) => file.replace(/^\d+-/, '') === `${id}.tsx`);
    if (name) return `${dir}/${name}`;
  }
  return null;
}

/**
 * The files a project's scenes are made of, as sorted paths inside it: everything in scenes/ and bars/, however deep,
 * and the `shared` modules its project.ts lists. A tool's files aren't among them.
 */
export function listProjectSceneFiles(project: string, shared: readonly string[] = []): string[] {
  const inScenes = PROJECT_SCENE_DIRS.flatMap((dir) => (existsSync(join(project, dir))
    ? readdirSync(join(project, dir), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
      .map((entry) => relative(project, join(entry.parentPath, entry.name)).split(sep).join('/'))
    : []));
  return [...new Set([...inScenes, ...shared])].toSorted();
}
