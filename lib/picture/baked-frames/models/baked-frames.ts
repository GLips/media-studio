// baked-frames.ts: frames rendered ahead of time by any renderer (Blender, an offline painter, a print recipe) and
// played back as images. Each frame is trimmed to what it shows and registered to one point the whole set shares, so a
// figure's frames can stand on a floor line and a full picture's frames can fill the frame.

/**
 * One baked image and the box its pixels fill, in registration heights from the set's registration point: `left` -0.5
 * starts half a registration height left of it, `top` -1 a whole height above it.
 */
export type BakedFrame = { readonly src: string; readonly left: number; readonly top: number; readonly width: number; readonly height: number };

/** A span's baked frames, one per drawing at `rate` per second from the span's start. One frame holds for the whole span. */
export type BakedFrames = { readonly rate: number; readonly frames: readonly BakedFrame[] };

/** The frame showing `seconds` into the span. A time past the last frame throws: the frames need baking again. */
export function bakedFrameAt({ rate, frames }: BakedFrames, seconds: number): BakedFrame {
  // A whole frame count reached by float arithmetic can land a hair short of its integer.
  const frame = frames.length === 1 ? frames[0] : frames[Math.floor(seconds * rate + 1e-8)];
  if (!frame) throw new Error(`baked frames end at ${frames.length / rate}s, before ${seconds}s: bake them again for the longer span`);
  return frame;
}
