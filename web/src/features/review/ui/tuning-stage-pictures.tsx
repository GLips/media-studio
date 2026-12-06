import { Box } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { Thumbnail } from '@remotion/player';
import { useContext, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Freeze, Internals, Sequence, useCurrentFrame, useCurrentScale, useVideoConfig } from 'remotion';
import { CompositionPicture } from '#lib/picture/composition/studio/composition-picture.tsx';
import { compositionVideoFormat } from '#lib/picture/composition/studio/video-tuning.ts';
import type { StagePictures } from './tuning-stage-player.tsx';
import { PicturePreviewCache, type PicturePreviewLayer } from '#lib/picture/frame/studio/picture-preview-cache.ts';
import { PreparedPicture, type PreparedClip } from './tuning-prepared-clip.tsx';
import { clampTuningFrame } from './tuning-loop.ts';

type Slot = Pick<StagePictures, 'take' | 'modules' | 'subject' | 'warmth'> & { clip?: PreparedClip };
const styles = stylex.create({
  projected: (width: number, height: number, scale: number) => ({
    position: 'absolute', inset: 0, width, height, transformOrigin: 'top left', transform: `scale(${scale})`,
  }),
});
const silent = { playerMuted: true, mediaVolume: 0 };

function StagePicture({ take, modules, subject, clip, warmth }: Slot) {
  const masterFrame = useCurrentFrame(), { fps } = useVideoConfig();
  const volume = useContext(Internals.MediaVolumeContext);
  const { piece, frames, fps: sourceFps } = take.resolved;
  const { height, width } = compositionVideoFormat(piece, subject);
  const draft = useMemo(() => ({ scale: Math.min(.5, 640 / compositionVideoFormat(piece).width), rehearsal: true, cacheFrames: true }), [piece]);
  const cache = useMemo(() => {
    const generation = JSON.stringify([modules.project, modules.epoch, subject]);
    return { generation, pane: take.side, inputs: (at: number) => warmth.inputs(take, at), forgetLayer: warmth.forgetLayer,
      layer: (at: number, id: string, entry: PicturePreviewLayer) => warmth.note(take, at, id, entry) };
  }, [modules, subject, take, warmth]);
  const props = useMemo(() => ({ video: piece, tuningSubject: subject, previsClips: modules.previsClips, sfxCues: modules.sfxCues,
    draft, captions: false, probe: false, blockouts: false }), [piece, subject, modules, draft]);
  const local = Math.round((masterFrame / fps + take.offset) * sourceFps);
  const frame = clampTuningFrame(local, frames);
  // The player runs at the audible take's fps. A different-rate silent take samples the very same tick.
  const thumbnailSize = { width, height };
  const useClip = clip && clip.from <= frame && frame < clip.end;
  if (sourceFps !== fps && useClip) return <Thumbnail component={PreparedPicture} inputProps={{clip, muted: true}} frameToDisplay={frame}
    compositionWidth={width} compositionHeight={height} durationInFrames={frames} fps={sourceFps} style={thumbnailSize} />;
  if (sourceFps !== fps) return <PicturePreviewCache value={cache}><Thumbnail component={CompositionPicture} inputProps={props} frameToDisplay={frame}
    compositionWidth={width} compositionHeight={height} durationInFrames={frames} fps={sourceFps} style={thumbnailSize} /></PicturePreviewCache>;
  const picture = useClip ? <PreparedPicture clip={clip} muted={!take.audible}/> : <PicturePreviewCache value={cache}><CompositionPicture {...props}/></PicturePreviewCache>;
  return <Internals.MediaVolumeContext value={take.audible ? volume : silent}>
    {local !== frame ? <Freeze frame={frame}>{picture}</Freeze> :
      <Sequence from={-Math.round(take.offset * fps)} durationInFrames={frames} layout="none">{picture}</Sequence>}
  </Internals.MediaVolumeContext>;
}

/** Portal the other picture from inside this Player. Both surfaces commit in the same React frame and buffer together. */
export function TuningStagePictures({ take, peer, modules, subject, screen, onDrawn, prepared, warmth }: StagePictures) {
  const frame = useCurrentFrame(), { isBuffering } = useContext(Internals.SetTimelineContext);
  useLayoutEffect(() => onDrawn({ frame, buffering: isBuffering }), [frame, isBuffering, onDrawn]);
  const scale = useCurrentScale(), { width, height } = useVideoConfig();
  return <>
    <StagePicture warmth={warmth} clip={prepared?.take} take={take} modules={modules} subject={subject}/>
    {screen && peer && createPortal(<Box {...stylex.props(styles.projected(width, height, scale))}>
      <StagePicture warmth={warmth} clip={prepared?.peer} take={peer} modules={modules} subject={subject}/>
    </Box>, screen)}
  </>;
}
