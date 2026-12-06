import { useMemo } from 'react';
import type { CompositionTuningProps } from '#lib/picture/video/models/composition-props.ts';
import { CompositionPicture } from '#lib/picture/composition/studio/composition-picture.tsx';
import { resolveCompositionVideo } from '#lib/picture/composition/studio/video-tuning.ts';
import type { ProjectVideoModules } from '../controllers/project-video-modules.ts';

// Render GPU stages at rehearsal resolution. DOM text and video plates keep their source detail.
const rehearsal = { scale: .5, rehearsal: true };

/** Live review draws the candidate through the render composition's own picture root. */
export function ProjectVideoComposition({ modules, captions, tuningSubject, tuningValues }: CompositionTuningProps & {
  modules: ProjectVideoModules; captions: boolean;
}) {
  const video = useMemo(() => resolveCompositionVideo({ default: modules.video, tuning: modules.tuning },
    tuningSubject ?? { kind: 'video', composition: modules.project }, tuningValues), [modules, tuningSubject, tuningValues]);
  return <CompositionPicture video={video} previsClips={modules.previsClips} sfxCues={modules.sfxCues}
    draft={tuningSubject?.kind === 'video' ? rehearsal : undefined} tuningSubject={tuningSubject} captions={captions} probe={false} blockouts={false} />;
}
