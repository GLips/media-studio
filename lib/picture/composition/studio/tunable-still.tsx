import { useMemo } from 'react';
import type { TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { StillPreset } from '#lib/picture/stills/models/still-presets.ts';
import { StillPresetContext } from '#lib/picture/stills/studio/stills.tsx';
import { resolveCompositionStill, stillSize, type StillTuningSource } from './still-tuning.ts';
import { StillProbe } from '#lib/picture/stills/studio/still-probe.tsx';
import { PictureRoot } from '#lib/picture/readback/studio/picture-root.tsx';

/** The same bound design, preset and variant used by its Remotion composition and by the review thumbnail. */
export function TunableStill({ source, design, preset, variant, tuningValues, ground }: {
  source: StillTuningSource; design: string; preset: StillPreset; variant: string; tuningValues?: TuningValues; ground?: boolean;
}) {
  const stills = useMemo(() => resolveCompositionStill(source, { kind: 'still', design, preset, variant }, tuningValues),
    [source, design, preset, variant, tuningValues]);
  stillSize(stills, { kind: 'still', design, preset, variant });
  const { component: Design, variants } = stills.designs[design];
  return <PictureRoot><StillPresetContext value={preset}><StillProbe ground={ground}><Design {...variants[variant].props} /></StillProbe></StillPresetContext></PictureRoot>;
}
