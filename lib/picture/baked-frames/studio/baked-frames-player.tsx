// baked-frames-player.tsx: a set of baked frames played back, showing the one at `seconds` into their span.
import { bakedFrameAt, type BakedFrames } from '../models/baked-frames.ts';
import { BakedFrameImage, type BakedFrameImageProps } from './baked-frame-image.tsx';

type BakedFramesPlayerProps = { frames: BakedFrames; seconds: number } & Omit<BakedFrameImageProps, 'baked'>;

export function BakedFramesPlayer({ frames, seconds, placement, style }: BakedFramesPlayerProps) {
  return <BakedFrameImage baked={bakedFrameAt(frames, seconds)} placement={placement} style={style} />;
}
