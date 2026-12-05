// Video.tsx: a project's video as a composition: its scenes (crossfading where they meet), its voice lines, the
// captions in its style, and the reports lib/output/render/engine/render-pipeline.ts reads back.
//
// Painting is decided from the composition's frame alone (scenesAtFrame), exactly as the timeline lays it out. The Sequences
// around each scene and voice line are for the Studio's timeline, where they show up by name, and for mounting.

import { useMemo, useRef } from 'react';
import { AbsoluteFill, Sequence, useCurrentFrame, useRemotionEnvironment, useVideoConfig } from 'remotion';
import { levelGain, musicBedGainAt, musicBedPlayback, recordedPieceClips, VOICE_LUFS } from '#lib/timing/sound/models/mix.ts';
import { libraryMediaUrl } from '#lib/footage/library/studio/library-media.ts';
import type { PrevisClip } from '#lib/footage/previs/studio/previs.ts';
import type { VideoProps } from '#lib/picture/video/models/composition-props.ts';
import { PrevisClipPlayer } from '#lib/footage/previs/studio/previs.tsx';
import { unmeasuredAttrs } from '#lib/picture/measurement/studio/motion-tag.ts';
import { FrameProbe } from '#lib/picture/measurement/studio/probe.tsx';
import { PageTraceContext, PageTraceDetailContext, PageTraceFrameContext } from '#lib/picture/profiling/studio/page-trace-context.ts';
import { traceDetailCovers } from '#lib/platform/trace/models/trace-detail.ts';
import { NO_PAGE_TRACE, renderPageTrace } from '#lib/platform/trace/studio/page-trace.ts';
import { logToRenderHost } from '#lib/platform/browser/studio/render-page-log.ts';
import { SceneContext } from '#lib/picture/video/studio/scene.tsx';
import { SFX, Sfx, SfxCueListAudio, SfxCueListPlaying, type SfxCueSound } from '#lib/timing/sound/studio/sfx.tsx';
import { SoundClip, SoundClipProbe } from '#lib/timing/sound/studio/sound-clip.tsx';
import { sceneClockAt, scenesAtFrame } from '#lib/timing/timeline/models/video-layout.ts';
import { laidVideoOf, videoFormatOf, type LaidScene, type LaidVideo, type VideoDef } from '#lib/picture/video/studio/video.ts';
import { BurnedCaptions, burnedCaptionPages, CaptionBandContext } from '#lib/picture/captions/studio/caption-style.tsx';
import { previsSpan, videoCaptionsOf, videoPlaysBeatClicks } from '#lib/picture/video/studio/video-timeline-report.ts';
import { PictureDrawnContext } from '#lib/picture/frame/studio/picture-drawn.ts';
import { PictureDraftContext } from '#lib/picture/frame/studio/picture-draft.ts';
import { VideoTransparentContext } from '#lib/picture/frame/studio/video-format.ts';
import { LensModeContext } from '#lib/picture/lens/studio/lens-mode-context.ts';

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

export function Video({ video, previsClips, sfxCues, captions, probe, blockouts, auditionSfxCueList = false, traceDetail, lens = 'fast', picture = true, draft, soundClips = false }: VideoProps & VideoProjectModules & { video: VideoDef }) {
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
        {tl.scenes.map((scene, k) => {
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
      {videoPlaysBeatClicks(video) && <BeatClickAudio timeline={video.timeline} fps={fps} />}
      {captions && <BurnedCaptions style={captioned.style} pages={pages} t={t} />}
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
  const { at, from, duration, loop } = musicBedPlayback(bed, seconds, fps);
  const gain = useMemo(() => {
    const gainAt = musicBedGainAt(bed, tl.cues, seconds, fps);
    return (elapsed: number) => gainAt(at + elapsed);
  }, [at, bed, tl, seconds, fps]);
  return duration > 0 ? <SoundClip src={bed.track.src} t={t} at={at} from={from} duration={duration} loop={loop} volume={gain} id="music" /> : null;
}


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
export function BlockoutSolo({ video, scene: sceneId }: { video: VideoDef; scene: string; seconds?: number }) {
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
