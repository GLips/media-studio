import { Video } from '@remotion/media';
import { Sequence } from 'remotion';
import type { VideoDef } from '#lib/picture/video/studio/video.ts';
import type { TuningSubject } from '#lib/platform/tuning/models/tuning.ts';
import type { StagePictures } from './tuning-stage-player.tsx';
import type { TuningStageTake } from './tuning-viewer-props.ts';
import { clampTuningFrame } from './tuning-loop.ts';

type Slot = TuningStageTake<VideoDef>;
export type PreparedClip = { from: number; end: number; src: string };
const clips = new Map<string, { source: string; clip: PreparedClip }>();
export type PreparedPictures = { take: PreparedClip; peer?: PreparedClip };

function hasClip(value: unknown): value is { clip: string } {
  return !!value && typeof value === 'object' && 'clip' in value && typeof value.clip === 'string' && /^[a-f0-9]{64}$/.test(value.clip);
}

export function PreparedPicture({ clip, muted }: { clip: PreparedClip; muted: boolean }) {
  return <Sequence from={clip.from} durationInFrames={clip.end - clip.from}><Video src={clip.src} muted={muted} /></Sequence>;
}

/** Convert a requested master range to exact half-open source frames in each pane. */
export function sourcePassage(slot: Slot, from: number, end: number, fps: number) {
  const sourceFrame = (master: number) => clampTuningFrame((master / fps + slot.offset) * slot.resolved.fps, slot.resolved.frames);
  return { from: sourceFrame(from), end: sourceFrame(end - 1) + 1 };
}

export async function prepareStagePictures(sources: Pick<StagePictures, 'modules' | 'take' | 'peer'>, subject: TuningSubject,
  from: number, end: number, fps: number, signal: AbortSignal): Promise<PreparedPictures> {
  const { modules, take, peer } = sources;
  const url = '/studio-tuning-preview/' + encodeURIComponent(modules.project);
  const unique = new Map<string, Promise<PreparedClip>>();
  async function clipFor(slot: Slot) {
    const range = sourcePassage(slot, from, end, fps);
    const values = slot.resolved.values ?? slot.values;
    if (!modules.epoch || !values) throw new Error('Missing the source generation or settings for this rehearsal.');
    const round = { project: modules.project, epoch: modules.epoch, subject };
    const source = JSON.stringify([round, values]);
    const request = JSON.stringify({ round, values, ...range });
    const pending = unique.get(request);
    if (pending) return pending;
    const result = (async () => {
      for (const [id, found] of clips) {
        if (found.source !== source || found.clip.from > range.from || found.clip.end < range.end) continue;
        // The server can evict its oldest clips between rehearsals.
        // oxlint-disable-next-line no-await-in-loop -- normally only one matching trim, stop at the first resident clip
        const resident = await fetch(found.clip.src, { method: 'HEAD', signal });
        clips.delete(id);
        if (resident.ok) { clips.set(id, found); return found.clip; }
      }
      const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: request, signal });
      if (!response.ok) throw new Error(await response.text());
      const data: unknown = await response.json();
      if (!hasClip(data)) throw new Error('Invalid preview clip response.');
      const clip = { ...range, src: url + '?clip=' + encodeURIComponent(data.clip) };
      clips.set(request, {source, clip});
      if (clips.size > 32) clips.delete(clips.keys().next().value!);
      return clip;
    })();
    unique.set(request, result);
    return result;
  }
  const [main, other] = await Promise.all([clipFor(take), peer && clipFor(peer)]);
  return { take: main, peer: other };
}
