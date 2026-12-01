// project-video.ts: a project's video.tsx loaded in Node, and the timeline report a render reads from it with no page.

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { VideoDef } from '#lib/picture/video/studio/video.ts';
import type { TimelineReport } from '#lib/picture/video/models/timeline-report.ts';

/** The VideoDef `project`'s video.tsx default-exports, its .tsx transpiled and its assets file URLs as it loads. */
export async function importProjectVideo(project: string): Promise<VideoDef> {
  await import('./tsx-test-hooks.ts');
  // SAFETY: a project's video.tsx default-exports its VideoDef (DEFAULT_EXPORT_MODULE_GLOBS).
  return ((await import(pathToFileURL(join(project, 'video.tsx')).href)) as { default: VideoDef }).default;
}

/** `project`'s timeline report, as its composition lays the video out. */
export async function readProjectTimelineReport(project: string): Promise<TimelineReport> {
  const video = await importProjectVideo(project);
  // Imported after the hooks: it loads caption styles from .tsx.
  const { videoTimelineReport } = await import('#lib/picture/composition/studio/video-timeline-report.ts');
  return videoTimelineReport(video);
}
