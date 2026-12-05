import { Thumbnail } from '@remotion/player';
import { useMemo } from 'react';
import { stillSize, type NativeStillSubject, type StillTuningSource } from '#lib/picture/composition/studio/still-tuning.ts';
import type { TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { DEFAULT_VIDEO_FORMAT } from '#lib/picture/frame/models/frame.ts';

const loadStill = () => import('#lib/picture/composition/studio/tunable-still.tsx').then(({ TunableStill }) => ({ default: TunableStill }));
const FILL_WIDTH = { width: '100%' } as const;

/** One frozen native design, in the format named by the review binding. */
export function ProjectStillPreview({ source, subject, tuningValues }: { source: StillTuningSource; subject: NativeStillSubject; tuningValues?: TuningValues }) {
  if (!source.default) throw new Error('Project has no stills');
  const { preset, width, height } = stillSize(source.default, subject);
  const inputProps = useMemo(() => ({ source, design: subject.design, variant: subject.variant, preset, tuningValues }), [source, subject.design, subject.variant, preset, tuningValues]);
  return <Thumbnail lazyComponent={loadStill} inputProps={inputProps} compositionWidth={width} compositionHeight={height}
    durationInFrames={1} frameToDisplay={0} fps={DEFAULT_VIDEO_FORMAT.fps} style={FILL_WIDTH} />;
}
