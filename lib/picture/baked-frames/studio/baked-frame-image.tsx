// baked-frame-image.tsx: a baked frame placed in its parent box, which it measures in `frame` pixels.
import type { CSSProperties } from 'react';
import { Img } from 'remotion';
import type { FrameSize } from '#lib/picture/frame/models/frame.ts';
import type { BakedFrame } from '../models/baked-frames.ts';

/**
 * Where the set's registration point lands (`x`, `y`) and how tall a registration height stands, in pixels of a parent
 * box `frame` pixels in size. A full picture baked with its top-left as the registration point and its height as the
 * registration height fills its parent at `{ x: 0, y: 0, height: frame.height }`.
 */
export type BakedFramePlacement = { readonly x: number; readonly y: number; readonly height: number; readonly frame: FrameSize };

export type BakedFrameImageProps = { baked: BakedFrame; placement: BakedFramePlacement; style?: CSSProperties };

export function BakedFrameImage({ baked, placement: { x, y, height, frame }, style }: BakedFrameImageProps) {
  return <Img src={baked.src} style={{
    ...style, position: 'absolute',
    left: `${100 * (x + baked.left * height) / frame.width}%`, top: `${100 * (y + baked.top * height) / frame.height}%`,
    width: `${100 * baked.width * height / frame.width}%`, height: `${100 * baked.height * height / frame.height}%`,
  }} />;
}

