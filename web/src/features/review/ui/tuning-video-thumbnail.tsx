import { Text } from '@mantine/core';
import { Thumbnail } from '@remotion/player';
import { memo, useMemo } from 'react';
import type { TuningRoundKey, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { useProjectVideo } from '#web/features/video-preview/index.ts';

const picture = () => import('#lib/picture/composition/studio/composition-picture.tsx').then(module => ({ default: module.CompositionPicture }));
const fit = { width: '100%' } as const;

/** A tile draws one composition frame without mounting another playback clock or audio transport. */
export const TuningVideoThumbnail = memo(function TuningVideoThumbnail({ round, values, frame, size }: {
  round: TuningRoundKey; values: TuningValues; frame: number; size: { width: number; height: number };
}) {
  const load = useProjectVideo(round.project);
  const source = load.state === 'ready' ? load.modules : null;
  const subject = round.subject;
  const prepared = useMemo(() => {
    if (!source) return null;
    const resolved = source.tuning?.resolve(subject, values);
    if (!resolved) return null;
    const input = {
    draft: subject.kind === 'video' ? { scale: Math.min(.5, 240 / size.width) } : undefined,
    video: resolved.piece,
    tuningSubject: subject, previsClips: source.previsClips, sfxCues: source.sfxCues, captions: false, blockouts: false, probe: false,
    };
    return {input, resolved};
  }, [source, subject, values, size.width]);
  if (!prepared) return <Text size="xs">{load.state === 'failed' ? load.error : 'Loading frame…'}</Text>;
  const {input, resolved} = prepared;
  return <Thumbnail lazyComponent={picture} inputProps={input} frameToDisplay={frame}
    compositionWidth={size.width} compositionHeight={size.height} fps={resolved.fps}
    durationInFrames={resolved.frames} style={fit} />;
});
