import { Box } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { Thumbnail } from '@remotion/player';
import { useContext, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Freeze, Internals, Sequence, useCurrentFrame, useCurrentScale, useVideoConfig } from 'remotion';
import { CompositionPicture } from '#lib/picture/composition/studio/composition-picture.tsx';
import { compositionVideoFormat } from '#lib/picture/composition/studio/video-tuning.ts';
import type { StagePictures } from './tuning-stage-player.tsx';
import { clampTuningFrame } from './tuning-loop.ts';

type Slot = Pick<StagePictures, 'take' | 'modules' | 'subject'>;
const styles = stylex.create({
  projected: (width: number, height: number, scale: number) => ({
    position: 'absolute', inset: 0, width, height, transformOrigin: 'top left', transform: `scale(${scale})`,
  }),
});
const silent = { playerMuted: true, mediaVolume: 0 };

function StagePicture({ take, modules, subject }: Slot) {
  const masterFrame = useCurrentFrame(), { fps } = useVideoConfig();
  const volume = useContext(Internals.MediaVolumeContext);
  const { piece, frames, fps: sourceFps } = take.resolved;
  const { height, width } = compositionVideoFormat(piece, subject);
  const draft = useMemo(() => ({ scale: Math.min(.5, 640 / compositionVideoFormat(piece).width), cacheFrames: true }), [piece]);
  const props = useMemo(() => ({ video: piece, tuningSubject: subject, previsClips: modules.previsClips, sfxCues: modules.sfxCues,
    draft, captions: false, probe: false, blockouts: false }), [piece, subject, modules, draft]);
  const local = Math.round((masterFrame / fps + take.offset) * sourceFps);
  const frame = clampTuningFrame(local, frames);
  // The player runs at the audible take's fps. A different-rate silent take samples the very same tick.
  const thumbnailSize = { width, height };
  if (sourceFps !== fps) return <Thumbnail component={CompositionPicture} inputProps={props} frameToDisplay={frame}
    compositionWidth={width} compositionHeight={height} durationInFrames={frames} fps={sourceFps} style={thumbnailSize} />;
  const picture = <CompositionPicture {...props}/>;
  return <Internals.MediaVolumeContext value={take.audible ? volume : silent}>
    {local !== frame ? <Freeze frame={frame}>{picture}</Freeze> :
      <Sequence from={-Math.round(take.offset * fps)} durationInFrames={frames} layout="none">{picture}</Sequence>}
  </Internals.MediaVolumeContext>;
}

/** Portal the other picture from inside this Player. Both surfaces commit in the same React frame and buffer together. */
export function TuningStagePictures({ take, peer, modules, subject, screen, onDrawn }: StagePictures) {
  const frame = useCurrentFrame(), { isBuffering } = useContext(Internals.SetTimelineContext);
  useLayoutEffect(() => onDrawn({ frame, buffering: isBuffering }), [frame, isBuffering, onDrawn]);
  const scale = useCurrentScale(), { width, height } = useVideoConfig();
  return <>
    <StagePicture take={take} modules={modules} subject={subject}/>
    {screen && peer && createPortal(<Box {...stylex.props(styles.projected(width, height, scale))}>
      <StagePicture take={peer} modules={modules} subject={subject}/>
    </Box>, screen)}
  </>;
}
