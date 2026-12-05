// studio-app-project-modules.ts: the studio app's Vite plugin for playing projects live in the browser (the
// video-preview feature), standing in for what project-bundle.ts gives a Remotion bundle. A bundle holds one project;
// the app plays any, so each bundle-time module is found per project here:
// - `<project>/video.tsx?studio-project-modules`: the project's previs clips and cue list, rewritten on load by
//   the writers a bundle runs, so a project never bundled still plays;
// - `@brand`, from a project's file: that project's generated/brand.ts, rewritten the same way;
// - `@paint-kits`: every workspace kit (one page plays any project, and the shot code reads kits by name).
//
// Typed by shape rather than by Vite's types: only lib/platform/web/engine/ imports vite, and it can't import the
// writers here.
import { tuningSourceEpoch } from './tuning-source-epoch.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { writePrevisClipsModule, previsClipsModuleFor } from '#lib/footage/previs/engine/previs-clips.ts';
import { writeProjectBrandModule } from '#lib/picture/brand/engine/project-brand.ts';
import { workspacePaintKitsModule } from '#lib/paint/paint-kit/engine/project-paint-kits.ts';
import { STUDIO_PROJECTS_DIR, STUDIO_PAINT_KITS_DIR } from '#lib/platform/project/engine/studio-project.ts';
import { sfxCueListFor, writeSfxCueModule } from '#lib/output/sfx-cues/engine/cue-module.ts';

/** The query the video-preview feature globs each project's video.tsx with, to import its generated modules. */
const STUDIO_PROJECT_MODULES_QUERY = '?studio-project-modules';

const STAMP_PAINT_KITS_ID = '\0studio-app:stamp-paint-kits';
const PROJECT_FILE = new RegExp(`^${STUDIO_PROJECTS_DIR.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}/([^/]+)/`);
const projectOfFile = (file: string | undefined) => (file === undefined ? undefined : PROJECT_FILE.exec(file)?.[1]);

type StudioAppPluginContext = { addWatchFile: (file: string) => void };
type StudioAppDevServer = {
  middlewares: { use(handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void): void };
};

/** Assignable to Vite's Plugin; vite.config.ts types it as one. */
export type StudioAppProjectModulesPlugin = {
  name: string;
  enforce: 'pre';
  configureServer: (server: StudioAppDevServer) => void;
  resolveId: (id: string, importer: string | undefined) => string | undefined;
  load: (this: StudioAppPluginContext, id: string) => string | undefined;
};

/**
 * the project's previs clips and cue list as one module. A writer's failure (a cue that won't render) becomes
 * the module's error, so the page's import rejects with its message rather than Vite's bare "failed to fetch".
 */
function projectModulesSource(context: StudioAppPluginContext, project: string): string {
  const dir = join(STUDIO_PROJECTS_DIR, project);
  // Only once it exists: Vite resolves a watched file as an import. generated/previs-clips.ts needs no watch, since
  // `studio gen video` rewrites it and it's imported.
  if (existsSync(sfxCueListFor(dir))) context.addWatchFile(sfxCueListFor(dir));
  let sfxCues: string;
  try {
    writePrevisClipsModule(dir);
    sfxCues = writeSfxCueModule(dir);
  } catch (error) {
    return `throw new Error(${JSON.stringify(`${project}'s generated modules: ${error instanceof Error ? error.message : String(error)}`)});\n`;
  }
  return `export { previsClips } from ${JSON.stringify(previsClipsModuleFor(dir))};\nexport { default as sfxCues } from ${JSON.stringify(sfxCues)};\n`;
}

export function studioAppProjectModulesPlugin(): StudioAppProjectModulesPlugin {
  return {
    name: 'studio-app-project-modules',
    enforce: 'pre',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const project = /^\/studio-tuning-epoch\/([a-zA-Z0-9_-]+)$/.exec(request.url ?? '')?.[1];
        if (!project || request.method !== 'GET') return next();
        if (!existsSync(join(STUDIO_PROJECTS_DIR, project))) {
          response.writeHead(404).end();
          return;
        }
        const epoch = tuningSourceEpoch(project);
        response.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end(epoch);
      });
    },
    resolveId(id, importer) {
      if (id === '@paint-kits') return STAMP_PAINT_KITS_ID;
      const project = projectOfFile(importer);
      // Outside a project nothing names a kit, so Vite reports the import as unresolved.
      if (id === '@brand' && project) return writeProjectBrandModule(join(STUDIO_PROJECTS_DIR, project));
      return undefined;
    },
    load(id) {
      if (id === STAMP_PAINT_KITS_ID) {
        const { source, kitFiles } = workspacePaintKitsModule(STUDIO_PAINT_KITS_DIR);
        for (const file of kitFiles) this.addWatchFile(file);
        return source;
      }
      const project = id.endsWith(`/video.tsx${STUDIO_PROJECT_MODULES_QUERY}`) ? projectOfFile(id) : undefined;
      return project ? projectModulesSource(this, project) : undefined;
    },
  };
}
