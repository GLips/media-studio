// Video.tsx: a project's video as a composition: its scenes (crossfading where they meet), its voice lines, the
// captions in its style, and the reports lib/output/render/engine/render-pipeline.ts reads back.
//
// Painting is decided from the composition's frame alone (scenesAtFrame), exactly as the timeline lays it out. The Sequences
// around each scene and voice line are for the Studio's timeline, where they show up by name, and for mounting.

import { useMemo, useRef } from 'react';
import { AbsoluteFill, Artifact, Sequence, useCurrentFrame, useRemotionEnvironment, useVideoConfig, type VideoConfig } from 'remotion';
import { sfxSoundLabel } from '#lib/timing/sound/models/library.ts';
import { levelGain, musicBedGainAt, recordedPieceClips, VOICE_LUFS } from '#lib/timing/sound/models/mix.ts';
import { libraryMediaUrl } from '#lib/footage/library/studio/library-media.ts';
import { previsRequestFor, previsSpan, type PrevisClip } from '#lib/footage/previs/studio/previs.ts';
import type { TimelineReport } from '#lib/picture/video/models/timeline-report.ts';
import type { BlockoutSoloProps, VideoProps } from '#lib/picture/video/models/composition-props.ts';
import { PrevisClipPlayer } from '#lib/footage/previs/studio/previs.tsx';
import { unmeasuredAttrs } from '#lib/picture/measurement/studio/motion-tag.ts';
import { FrameProbe } from '#lib/picture/measurement/studio/probe.tsx';
import { PageTraceContext, PageTraceDetailContext, PageTraceFrameContext } from '#lib/picture/profiling/studio/page-trace-context.ts';
import { traceDetailCovers } from '#lib/platform/trace/models/trace-detail.ts';
import { NO_PAGE_TRACE, renderPageTrace } from '#lib/platform/trace/studio/page-trace.ts';
import { logToRenderHost } from '#lib/platform/browser/studio/render-page-log.ts';
import { SceneContext } from '#lib/picture/video/studio/scene.tsx';
import { randomSeedFromKey } from '#lib/picture/motion/models/random.ts';
import { SFX, Sfx, SfxCueListAudio, SfxCueListPlaying, type SfxCueSound } from '#lib/timing/sound/studio/sfx.tsx';
import { SoundClip, SoundClipProbe } from '#lib/timing/sound/studio/sound-clip.tsx';
import { sceneClockAt, sceneTimes, scenesAtFrame } from '#lib/timing/timeline/models/video-layout.ts';
import { laidVideoOf, videoFormatOf, type LaidScene, type LaidVideo, type VideoDef } from '#lib/picture/video/studio/video.ts';
import { BurnedCaptions, burnedCaptionPages, CaptionBandContext, sidecarCaptionPages } from '#lib/picture/captions/studio/caption-style.tsx';
import { captionsToSrt, captionsToVtt } from '#lib/picture/captions/models/caption-sidecar.ts';
import { captionTrackOfVoice, type CaptionTrack } from '#lib/picture/captions/models/caption-track.ts';
import { pillCaptions } from '#lib/picture/captions/studio/pill-captions.tsx';
import type { CaptionStyle } from '#lib/picture/captions/studio/caption-style.tsx';
import { PictureDrawnContext } from '#lib/picture/frame/studio/picture-drawn.ts';
import { PictureDraftContext } from '#lib/picture/frame/studio/picture-draft.ts';
import { VideoTransparentContext } from '#lib/picture/frame/studio/video-format.ts';
import { LensModeContext } from '#lib/picture/lens/studio/lens-mode-context.ts';

export const TIMELINE_ARTIFACT = 'timeline.json';

// Made here, in the composition, rather than in a models module plain Node loads: a style is React.
const HOUSE_CAPTIONS = pillCaptions();

/** The video's caption style and what it captions: its table, or its voiced lines. */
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


function timelineReport(video: VideoDef, tl: LaidVideo, { fps, width, height, durationInFrames }: VideoConfig, sfxCueList: boolean, captions: { style: CaptionStyle; track: CaptionTrack }): string {
  const sidecar = captions.track.length ? sidecarCaptionPages(captions.style, captions.track, { width, height }) : null;
  const report: TimelineReport = {
    title: video.title,
    fps,
    width,
    height,
    transparent: videoFormatOf(video).transparent,
    duration: video.timeline.end / fps,
    durationInFrames,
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
      // Here rather than in the check, so a bad hold fails on frame 0, not after every frame has rendered.
      if ('hold' in promise && !(promise.for > 0 && (promise.within === undefined || promise.within >= 0))) {
        throw new Error(`scene ${scene.id}: hold "${promise.hold}" needs a \`for\` above 0 and a \`within\` of 0 or more`);
      }
      return { scene: scene.id, ...promise, start: scene.start + during.start, end: scene.start + during.end };
    })),
    sfxCueList,
    beatClicks: playsBeatClicks(video),
    sounds: (video.sounds ?? []).map(({ at, sound, id }, i) => {
      const takes = [sound].flat();
      return { id: String(id ?? i), at, sound: sfxSoundLabel(takes[randomSeedFromKey(id ?? i) % takes.length].request) };
    }),
  };
  return JSON.stringify(report);
}

/**
 * What a video plays from its project's generated modules: a bundle's `@previs-clips` and `@sfx-cues` (Root.tsx), or the
 * studio app's preview player. Props, not imports, so one page can play any project.
 */
export type VideoProjectModules = {
  /** Previs clips by previs scene id (generated/previs-clips.ts). */
  previsClips: Readonly<Record<string, PrevisClip>>;
  /** The cue list's rendered sounds (generated/sfx-cues.ts), or null with no sfx/cues.json. */
  sfxCues: readonly SfxCueSound[] | null;
};

// `reportTimeline` is off in the replay composition: its Freeze can land on frame 0 more than once, and Remotion
// refuses a second artifact with the same name.
export function Video({ video, previsClips, sfxCues, captions, probe, blockouts, auditionSfxCueList = false, traceDetail, lens = 'fast', picture = true, scenes = true, draft, soundClips = false, reportTimeline = true }: VideoProps & VideoProjectModules & { video: VideoDef; reportTimeline?: boolean }) {
  const frame = useCurrentFrame();
  const config = useVideoConfig(), { fps } = config;
  const tl = useMemo(() => laidVideoOf(video), [video]);
  const { transparent } = useMemo(() => videoFormatOf(video), [video]);
  const captioned = useMemo(() => videoCaptionsOf(video), [video]);
  const { width, height } = config;
  const pages = useMemo(() => burnedCaptionPages(captioned.style, captioned.burned, { width, height }), [captioned, width, height]);
  const root = useRef<HTMLDivElement>(null);
  const t = frame / fps;
  const painted = scenesAtFrame(tl, frame);
  const playsCueList = !!video.sfxCueList || auditionSfxCueList;
  const trace = useRemotionEnvironment().isRendering ? renderPageTrace(logToRenderHost) : NO_PAGE_TRACE;
  // A check measures the events a draft is made from, so it runs without a list.
  if (playsCueList && !sfxCues && !probe) throw new Error('this project has no sfx/cues.json: run studio sfx draft first');

  return (
    <AbsoluteFill ref={root} style={{ background: transparent ? undefined : '#fff', overflow: 'hidden' }}>
      <PageTraceContext value={trace}>
      <PageTraceDetailContext value={traceDetailCovers(traceDetail, frame)}>
      <PageTraceFrameContext value={frame}>
      <PictureDrawnContext value={picture}>
      <PictureDraftContext value={draft ?? null}>
      <LensModeContext value={lens}>
      <CaptionBandContext value={captioned.style.band}>
      <SfxCueListPlaying.Provider value={playsCueList}>
        {scenes && tl.scenes.map((scene, k) => {
          const paint = painted.find((p) => p.k === k);
          return (
            <Sequence key={scene.id} name={scene.id} from={scene.visible.from} durationInFrames={Math.max(1, scene.visible.to - scene.visible.from)} layout="none">
              {paint && <SceneLayer scene={scene} t={t} alpha={paint.alpha} transparent={transparent} clip={blockouts ? undefined : previsClipFor(previsClips, scene)} />}
            </Sequence>
          );
        })}
      </SfxCueListPlaying.Provider>
      </CaptionBandContext>
      </LensModeContext>
      </PictureDraftContext>
      </PictureDrawnContext>
      </PageTraceFrameContext>
      </PageTraceDetailContext>
      </PageTraceContext>
      {playsCueList && sfxCues && <SfxCueListAudio cues={sfxCues} />}
      {video.sounds?.map((s, i) => <Sfx key={i} sound={s.sound} at={s.at} t={t} id={s.id ?? i} volume={s.volume} />)}
      {tl.cues.map((cue) => (cue.src ? <VoiceLineSound key={cue.id} cue={cue} t={t} /> : null))}
      {video.bed && <MusicBedSound video={video} tl={tl} t={t} />}
      {playsBeatClicks(video) && <BeatClickAudio timeline={video.timeline} fps={fps} />}
      {captions && <BurnedCaptions style={captioned.style} pages={pages} t={t} />}
      {reportTimeline && frame === 0 && <Artifact filename={TIMELINE_ARTIFACT} content={timelineReport(video, tl, config, playsCueList, captioned)} />}
      {probe && <FrameProbe root={root} />}
      {soundClips && <SoundClipProbe root={root} />}
    </AbsoluteFill>
  );
}


/**
 * A voice line: a clip of its own, or the pieces of a recording it plays, each from where it starts in the file,
 * cross-fading at its cuts and faded at the line's edges (longer where an edge cuts into sound: RecordedSpeech's edges).
 */
function VoiceLineSound({ cue, t }: { cue: LaidVideo['cues'][number]; t: number }) {
  const gain = levelGain(cue.lufs!, VOICE_LUFS, `line ${cue.id}`), duration = cue.end - cue.start, src = cue.src!;
  // Memoised whole: a clip's volume function is sampled every millisecond each time it changes.
  const pieces = useMemo(() => (typeof src === 'string' ? [] : recordedPieceClips(src, duration).map((p) => Object.assign(p, { volume: (s: number) => gain * p.gain(s) }))), [src, gain, duration]);
  if (typeof src === 'string') return <SoundClip src={src} t={t} at={cue.start} volume={gain} id={`line ${cue.id}`} />;
  const file = libraryMediaUrl(src.item, src.file);
  return pieces.map((p, k) => (
    <SoundClip key={k} src={file} t={t} at={cue.start + p.at} from={p.start} duration={p.duration} volume={p.volume} id={`line ${cue.id}${k ? ` piece ${k + 1}` : ''}`} />
  ));
}

/** The bed under the whole video, ducked around every line, estimated ones included, so the Studio previews the final mix. */
function MusicBedSound({ video, tl, t }: { video: VideoDef; tl: LaidVideo; t: number }) {
  const bed = video.bed!;
  const { durationInFrames, fps } = useVideoConfig(), seconds = durationInFrames / fps;
  const gainAt = useMemo(() => musicBedGainAt(bed, tl.cues, seconds), [bed, tl, seconds]);
  return <SoundClip src={bed.track.src} t={t} at={0} from={bed.sourceStartSeconds ?? 0} duration={seconds} loop volume={gainAt} id="music" />;
}

/**
 * Whether `video` plays a click on each beat: cut to a tempo grid with no `bed` yet, so a render has a beat to hear
 * the cuts against rather than refusing a silent mix. A draft. Not on a recorded grid: its track exists, so no
 * `bed` there is a video.tsx that forgot it, which clicks would hide.
 */
const playsBeatClicks = (video: VideoDef) => !video.bed && video.timeline.spec.grid?.kind === 'tempo' && video.timeline.beatFrames.length > 0;

/**
 * A click on each grid beat, where the music will sound: a beat's hit frame plus the picture's lead over its sound.
 * Plain audio, so `studio check` and a cue list see no event.
 */
function BeatClickAudio({ timeline, fps }: { timeline: VideoDef['timeline']; fps: number }) {
  const cues = useMemo(() => {
    const [{ src, seconds, landsAt }] = SFX.click;
    const lead = timeline.spec.pictureLeadFrames ?? 0;
    return timeline.beatFrames.map((frame) => ({ id: `beat ${frame}`, at: (frame + lead) / fps, src, seconds, landsAt, volume: 1 }));
  }, [timeline, fps]);
  return <SfxCueListAudio cues={cues} />;
}


// A clip listed for a scene that no longer asks for previs is left unplayed, and kept, since it was paid for.
const previsClipFor = (clips: VideoProjectModules['previsClips'], scene: LaidScene): PrevisClip | undefined => (scene.previs ? clips[scene.id] : undefined);

// A transparent video's scene paints only what it draws, so in a crossfade each fades over the page, not over white.
// `overlay` false leaves out a previs scene's overlay: the blockout sent to the model is the shot alone.
function SceneLayer({ scene, t, alpha, transparent = false, clip, overlay = true }: { scene: LaidScene; t: number; alpha: number; transparent?: boolean; clip?: PrevisClip; overlay?: boolean }) {
  const clock = sceneClockAt(scene, t);
  return (
    <AbsoluteFill data-scene={scene.id} data-scene-t={clock.t} style={{ background: transparent ? undefined : '#fff', opacity: alpha }}>
      <VideoTransparentContext value={transparent}>
        <SceneContext.Provider value={clock}>
          {clip ? (
            <AbsoluteFill {...unmeasuredAttrs('generated clip')}><PrevisClipPlayer scene={scene} clip={clip} clock={clock} /></AbsoluteFill>
          ) : <SceneBody scene={scene} clock={clock} />}
          {overlay && scene.previs?.overlay && <AbsoluteFill><SceneOverlay scene={scene} clock={clock} /></AbsoluteFill>}
        </SceneContext.Provider>
      </VideoTransparentContext>
    </AbsoluteFill>
  );
}

/** One previs scene's blockout alone over its previsSpan, silent, without its overlay: the reference video `studio gen video` sends. */
export function BlockoutSolo({ video, scene: sceneId }: BlockoutSoloProps & { video: VideoDef }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = useMemo(() => laidVideoOf(video), [video]);
  const scene = tl.scenes.find((s) => s.id === sceneId)!;
  const { from } = previsSpan(tl, sceneId);
  return <CaptionBandContext value={videoCaptionsOf(video).style.band}><SceneLayer scene={scene} t={scene.start + from + frame / fps} alpha={1} overlay={false} /></CaptionBandContext>;
}

// A component of its own so a scene's render can call hooks.
const SceneBody = ({ scene, clock }: { scene: LaidScene; clock: ReturnType<typeof sceneClockAt> }) => <>{scene.render(clock)}</>;
const SceneOverlay = ({ scene, clock }: { scene: LaidScene; clock: ReturnType<typeof sceneClockAt> }) => <>{scene.previs?.overlay?.(clock)}</>;
