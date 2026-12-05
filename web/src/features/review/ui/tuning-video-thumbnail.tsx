import { Text } from '@mantine/core';
import { Thumbnail } from '@remotion/player';
import { useMemo } from 'react';
import { resolveCompositionVideo } from '#lib/picture/composition/studio/video-tuning.ts';
import type { TuningRoundKey } from '#lib/platform/tuning/models/tuning.ts';
import { useProjectVideo } from '#web/features/video-preview/index.ts';
import type { TuningViewerFrame } from './tuning-viewer-props.ts';

const picture = () => import('#lib/picture/composition/studio/composition-picture.tsx').then(module => ({ default: module.CompositionPicture }));
const fit = { width: '100%' } as const;

/** A tile draws one composition frame without mounting another playback clock or audio transport. */
export function TuningVideoThumbnail({ round, pane, size }: {
  round: TuningRoundKey; pane: TuningViewerFrame<unknown>; size: { width: number; height: number };
}) {
  const load = useProjectVideo(round.project);
  const source = load.state === 'ready' ? load.modules : null;
  const values = pane.take.values, subject = round.subject;
  const input = useMemo(() => source && ({
    video: resolveCompositionVideo({ default: source.video, tuning: source.tuning }, subject, values),
    tuningSubject: subject, previsClips: source.previsClips, sfxCues: source.sfxCues, captions: false, blockouts: false, probe: false,
  }), [source, subject, values]);
  if (!input) return <Text size="xs">{load.state === 'failed' ? load.error : 'Loading frame…'}</Text>;
  return <Thumbnail lazyComponent={picture} inputProps={input} frameToDisplay={pane.frame}
    compositionWidth={size.width} compositionHeight={size.height} fps={pane.resolved.fps}
    durationInFrames={pane.resolved.frames} style={fit} />;
}
