// video-timeline-report.ts: the video as its composition lays it out (TimelineReport), built from its VideoDef alone,
// so a render reads it in Node from the project's video.tsx with no page. The composition (Video.tsx) plays what this
// reports: its captions, its beat clicks, its scenes where laidVideoOf places them, a previs scene over its span.

import { sfxSoundLabel } from '#lib/timing/sound/models/library.ts';
import type { PrevisRequest, TimelineReport } from '#lib/picture/video/models/timeline-report.ts';
import { randomSeedFromKey } from '#lib/picture/motion/models/random.ts';
import { sceneTimes } from '#lib/timing/timeline/models/video-layout.ts';
import { laidVideoOf, videoFormatOf, type LaidScene, type LaidVideo, type VideoDef } from './video.ts';
import { sidecarCaptionPages, type CaptionStyle } from '#lib/picture/captions/studio/caption-style.tsx';
import { captionsToSrt, captionsToVtt } from '#lib/picture/captions/models/caption-sidecar.ts';
import { captionTrackOfVoice, type CaptionTrack } from '#lib/picture/captions/models/caption-track.ts';
import { pillCaptions } from '#lib/picture/captions/studio/pill-captions.tsx';

/**
 * Where a previs scene's blockout render starts, in scene seconds, and its time on screen in whole seconds. A previs
 * clip covers the scene's whole time on screen, crossfades included, so `from` is negative when the scene fades in.
 */
export function previsSpan(tl: LaidVideo, sceneId: string): { from: number; duration: number } {
  const scene = tl.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Error(`no scene "${sceneId}"; the scenes are ${tl.scenes.map((s) => s.id).join(', ')}`);
  const { visible } = scene;
  return { from: (visible.from - scene.from) / tl.fps, duration: Math.ceil((visible.to - visible.from) / tl.fps) };
}

/** What `studio gen video` asks for a previs scene: its blockout, prompt and span; none for any other scene. */
function previsRequestFor(tl: LaidVideo, scene: LaidScene): PrevisRequest | undefined {
  const { previs } = scene;
  return previs && { blockout: previs.blockout, prompt: previs.prompt, references: previs.references ?? [], audio: previs.audio ?? false, ...previsSpan(tl, scene.id) };
}

// Made here, in studio code, rather than in a models module: a style is React.
const HOUSE_CAPTIONS = pillCaptions();

/**
 * The video's caption style and what it captions: its table, or its voiced lines. `burned` is the track less the
 * lines the picture already shows; the .srt and .vtt page the whole `track`.
 */
export function videoCaptionsOf(video: VideoDef): { style: CaptionStyle; track: CaptionTrack; burned: CaptionTrack } {
  const { style = HOUSE_CAPTIONS, table, shownInPicture = [] } = video.captions ?? {};
  if (table && Object.keys(video.voice).length) throw new Error('the video has a voice and a caption table: a voiced video captions its lines, so drop the table');
  const track = table ?? captionTrackOfVoice(video.timeline, video.voice);
  const unknown = shownInPicture.filter((id) => !track.some((phrase) => phrase.id === id));
  if (unknown.length) throw new Error(`captions.shownInPicture names ${unknown.join(', ')}, which the video doesn't speak`);
  return { style, track, burned: track.filter((phrase) => !shownInPicture.includes(phrase.id)) };
}

/**
 * Whether `video` plays a click on each beat: cut to a tempo grid with no `bed` yet, so a render has a beat to hear
 * the cuts against rather than refusing a silent mix. A draft. Not on a recorded grid: its track exists, so no
 * `bed` there is a video.tsx that forgot it, which clicks would hide.
 */
export const videoPlaysBeatClicks = (video: VideoDef) => !video.bed && video.timeline.spec.grid?.kind === 'tempo' && video.timeline.beatFrames.length > 0;

/**
 * The video's timeline report. It throws for a scene's bad `expect`, so a bad hold fails before any frame renders.
 * `sfxCueList` is the video's own: an audition of the cue list (VideoProps.auditionSfxCueList) doesn't change it.
 */
export function videoTimelineReport(video: VideoDef): TimelineReport {
  const tl = laidVideoOf(video), { fps, width, height, transparent } = videoFormatOf(video), captions = videoCaptionsOf(video);
  const sidecar = captions.track.length ? sidecarCaptionPages(captions.style, captions.track, { width, height }) : null;
  return {
    title: video.title,
    fps,
    width,
    height,
    transparent,
    duration: video.timeline.end / fps,
    durationInFrames: tl.frames,
    scenes: tl.scenes.map((scene) => ({
      id: scene.id, from: scene.from, to: scene.to, visible: scene.visible, start: scene.start, dur: scene.dur, note: scene.note, rung: scene.rung, lines: Object.keys(scene.spans), previs: previsRequestFor(tl, scene),
    })),
    cues: tl.cues.map(({ id, start, end, text, src }) => {
      const scene = tl.scenes.find((sc) => id in sc.spans)!, span = scene.spans[id];
      const at = scene.start + span.start, line = video.voice[id], speech = line && 'speech' in line ? line.speech : undefined;
      const words = span.words.map((w) => ({ text: w.text, start: at + w.start, end: at + w.end }));
      if (!speech) return { id, start, end, text, voiced: src !== null, words };
      return { id, start, end, text, voiced: src !== null, words, speech: {
        scene: scene.id,
        removals: speech.removals.map((r) => Object.assign({}, r, { at: at + r.at })),
        unheard: speech.unheard.map((u) => ({ start: at + u.at, end: at + u.at + u.to - u.from, from: u.from, to: u.to })),
      } };
    }),
    captions: sidecar && { srt: captionsToSrt(sidecar), vtt: captionsToVtt(sidecar) },
    crossfades: tl.scenes.flatMap((scene, i) => (scene.xfade ? [{
      from: tl.scenes[i - 1].id, to: scene.id, start: scene.start - scene.xfade / 2, end: scene.start + scene.xfade / 2,
    }] : [])),
    expectations: tl.scenes.flatMap((scene) => (scene.expect?.(sceneTimes(scene)) ?? []).map(({ during, ...promise }) => {
      if ('hold' in promise && !(promise.for > 0 && (promise.within === undefined || promise.within >= 0))) {
        throw new Error(`scene ${scene.id}: hold "${promise.hold}" needs a \`for\` above 0 and a \`within\` of 0 or more`);
      }
      return Object.assign({ scene: scene.id }, promise, { start: scene.start + during.start, end: scene.start + during.end });
    })),
    sfxCueList: !!video.sfxCueList,
    beatClicks: videoPlaysBeatClicks(video),
    sounds: (video.sounds ?? []).map(({ at, sound, id }, i) => {
      const takes = [sound].flat();
      return { id: String(id ?? i), at, sound: sfxSoundLabel(takes[randomSeedFromKey(id ?? i) % takes.length].request) };
    }),
  };
}
