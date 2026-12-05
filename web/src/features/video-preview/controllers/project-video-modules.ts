// project-video-modules.ts: a project's video.tsx and the generated modules it plays with, imported in the browser
// through Vite, as storyboard-modules.ts imports its storyboard. Each project loads only when asked for, so one
// project that doesn't build leaves the rest playable.
//
// The generated modules come through `video.tsx?studio-project-modules`, which the app's Vite plugin
// (lib/output/render/engine/studio-app-project-modules.ts) answers by running the writers a render's bundle runs.
//
// Re-timing live: this module accepts its own updates, so an edit to storyboard.ts, a scene, or anything video.tsx
// imports stops here rather than reloading the page. Version and listeners live in `import.meta.hot.data`, shared by
// every copy.
import type { StillTuningSource } from '#lib/picture/composition/studio/still-tuning.ts';
import type { VideoTuningSource, VideoTuning } from '#lib/picture/composition/studio/video-tuning.ts';
import type { VideoDef } from '#lib/picture/video/studio/video.ts';
import type { VideoProjectModules } from '#lib/picture/composition/studio/Video.tsx';

// Globbed from this file: web/src/features/video-preview/controllers/ is five folders below the repo root, where work/ is.
const VIDEO_PROJECTS_PREFIX = '../../../../../work/projects/';

type ProjectVideoModuleSources = {
  stills: Record<string, () => Promise<StillTuningSource>>;
  videos: Record<string, () => Promise<VideoTuningSource>>;
  generated: Record<string, () => Promise<VideoProjectModules>>;
};

type ProjectVideoModulesShared = { sources?: ProjectVideoModuleSources; version?: number; listeners?: Set<() => void> };

// SAFETY: Vite types `hot.data` as any; this module is the only one that writes it, always in this shape.
const shared = (import.meta.hot?.data ?? {}) as ProjectVideoModulesShared;
shared.sources = {
  stills: import.meta.glob<StillTuningSource>('../../../../../work/projects/*/stills.tsx'),
  videos: import.meta.glob<VideoTuningSource>('../../../../../work/projects/*/video.tsx'),
  // The query must match STUDIO_PROJECT_MODULES_QUERY in the plugin; a glob takes only literals.
  generated: import.meta.glob<VideoProjectModules>('../../../../../work/projects/*/video.tsx', { query: '?studio-project-modules' }),
};
shared.version = (shared.version ?? -1) + 1;
shared.listeners ??= new Set();
import.meta.hot?.accept(() => {
  for (const listener of shared.listeners ?? []) listener();
});

/** Bumped each time a module any project's video imports changes on disk: a query key part. */
export const projectVideoModulesVersion = (): number => shared.version ?? 0;

/** Calls `listener` after each such change; returns the unsubscribe. */
export function onProjectVideoModulesChange(listener: () => void): () => void {
  shared.listeners?.add(listener);
  return () => shared.listeners?.delete(listener);
}

async function sourceEpoch(project: string): Promise<string> {
  const response = await fetch(`/studio-tuning-epoch/${encodeURIComponent(project)}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not read source generation for ${project} (HTTP ${response.status})`);
  const epoch = await response.text();
  if (!/^[a-f0-9]{64}$/.test(epoch)) throw new Error(`Invalid source generation for ${project}`);
  return epoch;
}

/** A project's video ready to play: its definition, and what it plays from generated/. */
export type ProjectVideoModules = VideoProjectModules & { project: string; video: VideoDef; tuning?: VideoTuning; epoch?: string };

/**
 * `project`'s video, or null for a project with no video.tsx (or one exporting no video, a stills-only project).
 * Throws when one doesn't load: a syntax error mid-edit, a scene that throws as it's defined, a cue that won't render.
 */
export async function importProjectVideoModules(project: string): Promise<ProjectVideoModules | null> {
  const { videos, generated } = shared.sources ?? {};
  const key = `${VIDEO_PROJECTS_PREFIX}${project}/video.tsx`;
  const loadVideo = videos?.[key], loadGenerated = generated?.[key];
  if (!loadVideo || !loadGenerated) return null;
  const [{ default: video, tuning }, { previsClips, sfxCues }] = await Promise.all([loadVideo(), loadGenerated()]);
  if (!video) return null;
  const epoch = tuning ? await sourceEpoch(project) : undefined;
  return { project, video, tuning, epoch, previsClips, sfxCues };
}

/** Source for a native design page. The module's bindings name the actual design, preset and variant. */
export async function importProjectStillModules(project: string) {
  const key = `${VIDEO_PROJECTS_PREFIX}${project}/stills.tsx`;
  const source = await shared.sources?.stills[key]?.();
  if (!source?.default) return null;
  const epoch = source.tuning ? await sourceEpoch(project) : undefined;
  return { project, source, stills: source.default, tuning: source.tuning, epoch };
}
