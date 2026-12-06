// Painted nodes sample the shared performance on their exposure clock.
import { paintAnimationFrameAt } from '#lib/paint/painting/models/stamp-group-motion.ts';
import type { PaintMoment } from '#lib/paint/painting/models/stamp-paint-frame-state.ts';

/** Seconds of the scene's clock, or of a node's time through its holds and freezes, which steps on the same grid. */
export type SceneSeconds = number & { readonly unit: 'scene seconds' };
/** A frame of the animation clock: whole frames at the scene's animation fps. */
export type AnimationFrame = number & { readonly unit: 'animation frames' };

// SAFETY: a brand marks which clock a number was read on; the number is unchanged.
export const sceneSeconds = (seconds: number) => seconds as SceneSeconds;
// SAFETY: as sceneSeconds, for a whole count of frames.
const animationFrame = (frame: number) => frame as AnimationFrame;

/** The animation frame scene time `t` falls in, by painting's rule. */
export const paintAnimationFrameOf = (t: SceneSeconds, animationFps: number) => animationFrame(paintAnimationFrameAt(t, animationFps));

/** When animation frame `frame` starts, in scene seconds. */
export const paintAnimationFrameStart = (frame: AnimationFrame, animationFps: number) => sceneSeconds(frame / animationFps);

/**
 * A node's clock, read by its writers and its boil inside its ancestors': `hold` shows a new drawing every `hold`
 * animation frames on the scene's grid; `freeze` stops it at scene second `freeze`.
 */
export type PaintNodeClock = { readonly hold: number } | { readonly freeze: number };

/** A step on scene time, outermost first: a node's holds and freezes. */
export type PaintSceneStep = { readonly kind: 'hold'; readonly frames: number } | { readonly kind: 'freeze'; readonly time: SceneSeconds };
const isWholeFrom1 = (n: number) => Number.isInteger(n) && n >= 1;

/** Why `clock` can't be a node's, or null. */
export function paintNodeClockProblem(clock: PaintNodeClock): string | null {
  if ('hold' in clock) return isWholeFrom1(clock.hold) ? null : `its hold is ${clock.hold} frames, not a whole number from 1`;
  return Number.isFinite(clock.freeze) ? null : `its freeze is at ${clock.freeze}s, not a finite time`;
}

/** A node's clock as a scene step. */
export const paintNodeClockStep = (clock: PaintNodeClock): PaintSceneStep =>
  'hold' in clock ? { kind: 'hold', frames: clock.hold } : { kind: 'freeze', time: sceneSeconds(clock.freeze) };

/** A node's `clock` as steps: none for no clock, or one paintNodeClockProblem refuses (it's reported apart). */
export const paintNodeClockSteps = (clock: PaintNodeClock | undefined): PaintSceneStep[] => (clock && !paintNodeClockProblem(clock) ? [paintNodeClockStep(clock)] : []);

/** The moment a scene step hands on. */
function sceneStepTime(step: PaintSceneStep, time: PaintMoment, animationFps: number): PaintMoment {
  if (step.kind === 'freeze') return { at: step.time, frame: step.time };
  const frame = paintAnimationFrameOf(sceneSeconds(time.frame), animationFps);
  const held = paintAnimationFrameStart(animationFrame(Math.floor(frame / step.frames) * step.frames), animationFps);
  return { at: held, frame: held };
}

/** A node's time at moment `t`: through each of its steps, outermost first. */
export const paintNodeTimeAt = (steps: readonly PaintSceneStep[], t: PaintMoment, animationFps: number) =>
  steps.reduce((time, step) => sceneStepTime(step, time, animationFps), t);


/** A single source owns this channel. Its node's exposure may hold or freeze the whole drawing. */
export type BoundPaintSource<C> = { readonly clip: C; readonly clock: readonly PaintSceneStep[]; readonly origin: string };
export type PaintLane<C> = readonly BoundPaintSource<C>[];

export function paintSourceAt<C>(lane: PaintLane<C>, t: PaintMoment, fps: number) {
  const play = lane[0];
  if (!play) return undefined;
  const moment = paintNodeTimeAt(play.clock, t, fps);
  return { play, time: moment.at, moment };
}
