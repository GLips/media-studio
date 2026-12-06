// stamp-group-motion.ts: a group that moves or boils over its scene. A moving group is painted once in its own place,
// its paper's grain, its brushes' grain and its randomness with it, and laid where it's moved to: its texture travels
// with it rather than swimming under it (stuck). A boiling group is painted afresh every few frames, on purpose.
// The paper's photograph moves with a group only if the group lies on its own paper, a cut-out (StampGroupPaper).
//
// A placement is laid as a warp's one-cell lattice (stamp-group-warp.ts); a group that bends has a warp of its own.

import type { StampPoint } from './stamp-region.ts';
import type { Performance } from '#lib/platform/tuning/models/move.ts';

/**
 * A group's placement at a key: `at` seconds into the scene, moved `x`, `y` pixels from where it's painted, turned
 * `rotation` radians and sized `scale` about its motion's pivot.
 */
export type StampGroupPlacement = { x: number; y: number; rotation: number; scale: number };

/** Placement in painted pixels and radians. Each moving property reads a performance on the scene clock. */
export type StampGroupMotion = { [K in keyof StampGroupPlacement]?: Performance<number> } & { pivot?: StampPoint };

/**
 * The paper a group's paint shows: `ground`, the painting's, staying put as the group moves; `own`, a collage's piece
 * of paper, carried with it (still, the same paper). Either way its lights lighten only its own paint; what it takes
 * out of the paint behind it is its knockout's (StampGroupScope's `knockout`).
 */
export type StampGroupPaper = 'ground' | 'own';

/**
 * Frames per second of the animation clock unless a scene says otherwise: "on twos" is 2/24 s at any render rate.
 * Held presentation clocks count these frames at every render rate.
 */
export const PAINT_ANIMATION_FPS = 24;

/** The animation frame scene-or-local time `t` falls in; the epsilon puts 2/24 s on frame 2, not 1. */
export const paintAnimationFrameAt = (t: number, animationFps: number) => Math.floor(t * animationFps + 1e-6);

/** Check the pivot once, then check placement on each exposure, including shutter samples. */
export function compileStampGroupMotion(motion: StampGroupMotion, groupId: string): StampGroupMotion {
  const { pivot } = motion;
  if (pivot && !(Number.isFinite(pivot.x) && Number.isFinite(pivot.y))) throw new Error(`stamp paint: ${groupId}'s motion pivot isn't finite`);
  return motion;
}

/** The group's offset, unwrapped turn and positive scale at the sampled scene time. */
export function stampGroupPlacementAt(motion: StampGroupMotion, t: number): StampGroupPlacement {
  const x = motion.x?.(t) ?? 0, y = motion.y?.(t) ?? 0, rotation = motion.rotation?.(t) ?? 0, scale = motion.scale?.(t) ?? 1;
  if (![x, y, rotation, scale].every(Number.isFinite) || scale <= 0) throw new Error(`stamp paint: placement at ${t}s needs finite values and a positive scale`);
  return { x, y, rotation, scale };
}

/** Where a point of the group's own layer lands in the scene, placed at `placement` about `pivot`. */
export function stampGroupSceneFromLayer({ x, y, rotation, scale }: StampGroupPlacement, point: StampPoint, pivot: StampPoint = { x: 0, y: 0 }): StampPoint {
  const dx = (point.x - pivot.x) * scale, dy = (point.y - pivot.y) * scale, cos = Math.cos(rotation), sin = Math.sin(rotation);
  return { x: pivot.x + x + cos * dx - sin * dy, y: pivot.y + y + sin * dx + cos * dy };
}
