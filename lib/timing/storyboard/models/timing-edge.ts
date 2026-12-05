import type { TuningEdge, TuningKnob, TuningMoment } from '#lib/platform/tuning/models/tuning.ts';
import type { Timeline } from '#lib/timing/timeline/models/timeline.ts';

/** Resolve a placement on the candidate video. Scene edges are cuts. */
export function tuningMomentFrame(timeline: Timeline, moment: TuningMoment): number {
  const scene = timeline.scene(moment.scene);
  const frame = 'cue' in moment ? timeline.cue(`${moment.scene}.${moment.cue}`) : scene[moment.edge === 'start' ? 'from' : 'to'];
  return frame + (moment.offsetFrames ?? 0);
}

type EdgeBinding = {
  edge: TuningEdge;
  valueAtFrame(timeline: Timeline, frame: number, current: number): number;
  /** For a section duration expressed in seconds, check the fill against the resolved span. */
  sectionSeconds?: boolean;
};
const bindingKey = Symbol('storyboard timing edge');

/** Attach a project's timing inverse. The timeline and the direct editor share the same value and bounds. */
export function withTimingEdge(knob: TuningKnob<number>, binding: EdgeBinding) {
  return { ...knob, editor: { ...knob.editor, view: 'timing' as const }, [bindingKey]: binding };
}

export function timingEdgeOf(knob: TuningKnob & { [bindingKey]?: EdgeBinding }) {
  return knob[bindingKey];
}

/** A single-frame nudge on a coarse grid advances one legal stop when nearest rounding would stall. */
export function timingGridValue({ min, max, step }: { min: number; max: number; step?: number }, value: number, current: number, delta: number) {
  if (!delta) return current;
  if (step === undefined) return Math.max(min, Math.min(max, value));
  let tick = Math.round((value - min) / step);
  if (Math.abs(delta) === 1 && tick === Math.round((current - min) / step)) tick += Math.sign(delta);
  const last = Math.floor((max - min) / step + 1e-8);
  return Number((min + step * Math.max(0, Math.min(last, tick))).toPrecision(15));
}
