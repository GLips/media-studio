import { motionCurves } from '#lib/picture/motion/models/motion.ts';
import { performance, type AngleMove, type Move } from '#lib/platform/tuning/models/move.ts';

/** A piece's box on the frame, top-left and size in the video's px, with its opacity, scale and turn about its centre. */
export type FlatPose = { x: number; y: number; w: number; h: number; opacity: number; scale: number; rotateDeg: number };

/**
 * The frame's view: the point of the frame at its centre, and a zoom about it. The frame's own centre at zoom 1 is
 * still: `{ cx: 960, cy: 540, zoom: 1 }` at 1920×1080.
 */
export type FlatView = { cx: number; cy: number; zoom: number };

export type FlatMoves<P> = { readonly [K in keyof P]?: readonly (K extends 'rotateDeg' ? AngleMove : Move<number>)[] };

/** Sample every moving coordinate independently, so a change to x lets an earlier tilt finish. */
export function flatPoseAt<P extends Record<string, number>>(rest: P, moves: FlatMoves<P>, frame: number): P {
  const pose = { ...rest };
  for (const channel in rest) {
    const score = moves[channel];
    if (score) {
      const eased: Move<number>[] = [];
      for (const move of score) eased.push({ ...move, ease: move.ease ?? motionCurves.expressive.standard });
      // SAFETY: every coordinate of this pose is numeric.
      pose[channel] = performance(rest[channel], eased)(frame) as P[typeof channel];
    }
  }
  return pose;
}
