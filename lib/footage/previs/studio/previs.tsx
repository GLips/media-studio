// previs.tsx: a previs scene playing its previs clip (see previs.ts) in place of its blockout.

import { HeldImage } from '#lib/picture/frame/studio/held-image.tsx';
import { Video } from '@remotion/media';
import { AbsoluteFill, Freeze, Sequence, useVideoConfig } from 'remotion';
import { previsClipStretches, type PrevisClip } from './previs.ts';
import { checkSourcePins } from '#lib/footage/capture/studio/take.ts';
import type { LaidScene } from '#lib/picture/video/studio/video.ts';
import type { SceneClock } from '#lib/timing/timeline/models/video-layout.ts';
import { SoundClip } from '#lib/timing/sound/studio/sound-clip.tsx';

/** A previs scene's clip at the scene's clock, retimed by its `previs.retime` if it has one. */
export function PrevisClipPlayer({ scene, clip, clock }: { scene: LaidScene; clip: PrevisClip; clock: SceneClock }) {
  const { fps } = useVideoConfig();
  const previs = scene.previs!;
  const style = { width: '100%', height: '100%' };
  if (previs.audio) {
    // Unfrozen, playing along with its sound. The scene's Sequence starts on its first visible frame now, which a
    // changed crossfade may have moved from where the clip starts.
    return (
      <>
        <Sequence from={Math.round(clip.from * fps) - (scene.visible.from - scene.from)} layout="none">
          <AbsoluteFill><Video src={clip.src} muted objectFit="cover" style={style} /></AbsoluteFill>
        </Sequence>
        <SoundClip src={clip.src} t={clock.t} at={clip.from} duration={clip.duration} id={`previs ${scene.id}`} />
      </>
    );
  }
  const pins = previs.retime?.(clock).map(([sceneTime, blockout]) => [sceneTime, blockout - clip.from] as const) ?? [[clip.from, 0] as const];
  checkSourcePins('previs clip', pins, (i) => pins[i][1] + clip.from);
  const lead = scene.from - scene.visible.from;
  const last = Math.round(clip.duration * fps) - 1;
  // Each straight stretch of the retime plays as video, so the live player streams it; a frame pinned per frame
  // makes the player seek the clip on every frame, which stutters. A held stretch is one frozen frame.
  return <>{previsClipStretches(pins, clip.duration, -lead / fps, (scene.visible.to - scene.from) / fps).map(({ from, to, source, rate }) => {
    const start = Math.round(from * fps) + lead, frames = Math.round(to * fps) + lead - start;
    if (frames <= 0) return null;
    const first = Math.min(Math.round(source * fps), last);
    return (
      <Sequence key={start} from={start} durationInFrames={frames} premountFor={fps}>
        {rate === 0
          ? <HeldImage identity={JSON.stringify([clip.src, first, fps])}>{publish =>
            <Freeze frame={first}><Video src={clip.src} muted objectFit="cover" style={style} onVideoFrame={publish} /></Freeze>}</HeldImage>
          : <Video src={clip.src} muted objectFit="cover" style={style} trimBefore={first} playbackRate={rate} />}
      </Sequence>
    );
  })}</>;
}
