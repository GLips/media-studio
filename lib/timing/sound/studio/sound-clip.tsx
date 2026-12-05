// sound-clip.tsx: every sound a video plays, placed on a scene's clock. Rendering, a clip plays nothing: it leaves a
// mark, SoundClipProbe gathers each frame's marks, and the mix (sound-mix.ts) plays them with the gain applied per
// sample. Studio and Player schedule the same envelope on Remotion's playback clock.
import { Audio } from '@remotion/media';
import { PreviewSoundEnvelope } from './preview-sound-envelope.tsx';
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Artifact, Sequence, useCurrentFrame, useDelayRender, useRemotionEnvironment, useVideoConfig } from 'remotion';
import { soundClipArtifactName, soundEnvelopeOf, type SoundClipFrameReport, type SoundClipMark } from '../models/sound-clip.ts';

export type SoundClipProps = {
  /** The sound's file, as the page loads it: an imported asset, a library media URL. */
  src: string;
  /** The scene clock now, in seconds, and the scene time the sound starts at. Outside a scene, video seconds. */
  t: number;
  at: number;
  /** Seconds into `src` where it starts playing. Default 0. */
  from?: number;
  /** Seconds to play. Default: to the end of `src`. */
  duration?: number;
  /** Plays `src` from `from` to its end over and over, for `duration`. */
  loop?: boolean;
  /** 0 or more, or a function of seconds into the sound (counting on through loops), for fades and ducking. Default 1. */
  volume?: number | ((seconds: number) => number);
  /** Names the sound in messages, and keeps two otherwise identical sounds at one instant apart. Default: its file name. */
  id?: string;
};

/** Plays `src` from `from` as the scene clock `t` reaches `at`, at `volume`. */
export function SoundClip({ src, t, at, from = 0, duration, loop = false, volume = 1, id }: SoundClipProps) {
  const { isRendering } = useRemotionEnvironment();
  const name = id ?? decodeURIComponent(src.split(/[/?#]/).findLast(Boolean) ?? src);
  if (loop && duration === undefined) throw new Error(`${name} loops, so give it a duration`);
  if (duration !== undefined && !(duration > 0)) throw new Error(`${name} plays for ${duration} s: give a duration above 0`);
  if (typeof volume === 'function' && duration === undefined) throw new Error(`${name}'s volume changes over it, so give it a duration`);
  return isRendering
    ? <SoundClipMarkSpan src={src} fromNow={at - t} from={from} duration={duration} loop={loop} volume={volume} id={name} />
    : <SoundClipPreview id={name} src={src} fromNow={at - t} from={from} duration={duration} loop={loop} volume={volume} />;
}

type PlacedProps = { src: string; fromNow: number; from: number; duration: number | undefined; loop: boolean; volume: number | ((seconds: number) => number) };

function SoundClipMarkSpan({ src, fromNow, from, duration, loop, volume, id }: PlacedProps & { id: string }) {
  // SAFETY: a volume that's a function comes with a duration (SoundClip).
  const gain = useMemo(() => soundEnvelopeOf(volume, duration!, id), [volume, duration, id]);
  const mark: SoundClipMark = { id, src: new URL(src, document.baseURI).href, from, duration: duration ?? null, loop, fromNow, gain };
  return <span hidden data-sound-clip={JSON.stringify(mark)} />;
}

function SoundClipPreview({ src, fromNow, from, duration, loop, volume, id }: PlacedProps & { id: string }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  // Work from one stable placement. Reconstructing it on successive frames can differ by a
  // floating-point epsilon, which the decoder treats as a new trim and seeks again.
  const start = Math.round((frame + fromNow * fps) * 1e6) / 1e6;
  const frameVolume = typeof volume === 'number' ? volume : (f: number) => volume(f / fps);
  const audio = (automated: boolean) => <Audio src={src} trimBefore={from * fps} {...(duration !== undefined && !loop && { trimAfter: (from + duration) * fps })}
    loop={loop} loopVolumeCurveBehavior="extend" volume={automated ? 1 : frameVolume}
    fallbackHtml5AudioProps={automated ? { useWebAudioApi: true } : undefined} />;
  // A one-frame attack needs to be decoded and queued before the picture reaches it.
  return (
    <Sequence from={start} durationInFrames={duration === undefined ? undefined : duration * fps}
      premountFor={fps} style={{ display: 'none' }} name="sound">
      {typeof volume === 'function' && duration !== undefined
        ? <PreviewSoundEnvelope fps={fps} volume={volume} duration={duration} id={id}>{audio}</PreviewSoundEnvelope>
        : audio(false)}
    </Sequence>
  );
}

/**
 * Reports the clips mounted on each frame as an artifact (soundClipArtifactName), for a render's sound walk. It sits
 * at the composition's root, so its frame is the video's.
 */
export function SoundClipProbe({ root }: { root: RefObject<HTMLDivElement | null> }) {
  const frame = useCurrentFrame();
  const { delayRender, continueRender } = useDelayRender();
  const [report, setReport] = useState<{ frame: number; content: string } | null>(null);
  const pending = useRef<number | null>(null);

  useLayoutEffect(() => {
    const handle = delayRender(`gathering frame ${frame}'s sound`);
    pending.current = handle;
    // A task later, so a mark mounted by an effect of this commit is in the page too.
    const timer = setTimeout(() => {
      const clips = [...root.current!.querySelectorAll<HTMLElement>('[data-sound-clip]')].map((el) => {
        // SAFETY: only SoundClipMarkSpan writes data-sound-clip, from a SoundClipMark.
        const mark = JSON.parse(el.dataset.soundClip!) as SoundClipMark & { scene: string | null };
        mark.scene = el.closest<HTMLElement>('[data-scene]')?.dataset.scene ?? null;
        return mark;
      });
      setReport({ frame, content: JSON.stringify({ frame, clips } satisfies SoundClipFrameReport) });
    });
    return () => {
      clearTimeout(timer);
      if (pending.current === handle) {
        continueRender(handle);
        pending.current = null;
      }
    };
  }, [frame, root, delayRender, continueRender]);

  useLayoutEffect(() => {
    if (report?.frame !== frame || pending.current === null) return;
    continueRender(pending.current);
    pending.current = null;
  }, [report, frame, continueRender]);

  return report?.frame === frame ? <Artifact filename={soundClipArtifactName(frame)} content={report.content} /> : null;
}
