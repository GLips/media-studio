// playblast.ts: `studio playblast`, the fast review loop for acting. A slice of the video drawn as a draft (one exposure
// a frame, at PLAYBLAST_SCALE, on the CPU's SwiftShader so it never queues for the GPU), with its sound, every frame
// drawn so the camera and cards move through an actor's holds; and from the same take, a still strip of each marked
// actor's exposures (playblast-strip.ts) for an agent to judge the motion from. Node only.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runFfmpegAsync } from '#lib/platform/ffmpeg/engine/ffmpeg.ts';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { actingMarksOf, type ActingFrameMark } from '#lib/picture/film/models/acting-marks.ts';
import { renderSliceFramesOf, type RenderSliceSpan } from '#lib/output/render/models/render-splice.ts';
import { SLICE_ENCODING, type RenderSession } from '#lib/output/render/engine/render-session.ts';
import { refuseSliceOutside } from '#lib/output/render/engine/render-slices.ts';
import { renderProgress } from '#lib/output/render/engine/render-pipeline.ts';
import { playblastActorTakes } from '../models/playblast-exposures.ts';
import { writePlayblastStrip } from './playblast-strip.ts';

/** A playblast's size against the video's: 540p of a 1080p video, enough to read a pose, a quarter of the pixels. */
export const PLAYBLAST_SCALE = 0.5;

/** What a playblast wrote: its video, and its strip (null when the slice marks no actor). */
export type PlayblastFiles = { readonly video: string; readonly strip: string | null };

/**
 * Draws `span` of the video as a playblast to `video` (an .mp4) and its strip to `strip` (a .png), in `session`, which
 * must draw on the CPU (openRenderSession's `device: 'cpu'`).
 */
export async function renderPlayblast(session: RenderSession, { span, video, strip }: { span: RenderSliceSpan; video: string; strip: string }): Promise<PlayblastFiles> {
  const timeline = await session.readTimeline(), frames = renderSliceFramesOf(timeline, span);
  refuseSliceOutside(timeline, frames);
  const marks: ActingFrameMark[] = [];
  await session.renderVideo({
    out: video, frames, sound: 'own', encoding: SLICE_ENCODING, width: Math.round(timeline.width * PLAYBLAST_SCALE), timeline,
    inputProps: session.props({ captions: true, draft: { scale: PLAYBLAST_SCALE } }), onProgress: renderProgress(video),
    onPageLine: (text) => void marks.push(...(actingMarksOf(text) ?? [])),
  });
  const takes = playblastActorTakes(marks, timeline), width = Math.round(timeline.width * PLAYBLAST_SCALE);
  if (!takes.length) return { video, strip: null };
  // The strip reads the frames back from the video it's beside, so it shows just what plays.
  return withStudioTemp('playblast', async (dir) => {
    await runFfmpegAsync(['-y', '-v', 'error', '-i', video, '-start_number', String(frames.from), join(dir, '%d.png')]);
    const drawn = readdirSync(dir).length;
    if (drawn !== frames.end - frames.from) throw new Error(`the playblast ${video} holds ${drawn} frames, not the ${frames.end - frames.from} drawn`);
    return { video, strip: await writePlayblastStrip(takes, { frameFile: (frame) => join(dir, `${frame}.png`), scale: PLAYBLAST_SCALE, frame: { width, height: Math.round((timeline.height * width) / timeline.width) }, out: strip }) };
  });
}
