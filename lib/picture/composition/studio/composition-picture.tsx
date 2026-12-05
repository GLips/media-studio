import { Freeze } from 'remotion';
import type { VideoProps } from '#lib/picture/video/models/composition-props.ts';
import type { VideoDef } from '#lib/picture/video/studio/video.ts';
import { PictureRoot } from '#lib/picture/readback/studio/picture-root.tsx';
import { BlockoutSolo, Video, type VideoProjectModules } from './Video.tsx';
import { proofFrame } from './video-tuning.ts';

/** The drawable subtree shared by live review and the frame sink. The sink observes the outer render frame. */
export function CompositionPicture({ video, tuningSubject, ...props }: VideoProps & VideoProjectModules & { video: VideoDef }) {
  if (tuningSubject?.kind === 'blockout') return <PictureRoot><BlockoutSolo video={video} scene={tuningSubject.scene} /></PictureRoot>;
  const picture = <Video video={video} {...props} />;
  return <PictureRoot>{tuningSubject?.kind === 'frame' ? <Freeze frame={proofFrame(video, tuningSubject)}>{picture}</Freeze> : picture}</PictureRoot>;
}
