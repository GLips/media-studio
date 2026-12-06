import { defineTuningKnob } from '#lib/platform/tuning/models/tuning-knobs.ts';
import type { TuningEdge, TuningKnob, TuningMoment, TuningResolvedLane } from '#lib/platform/tuning/models/tuning.ts';
import type { Timeline } from '#lib/timing/timeline/models/timeline.ts';

/** Resolve a placement on the candidate video. Scene edges are cuts. */
export function tuningMomentFrame(timeline: Timeline, moment: TuningMoment): number {
  const scene = timeline.scene(moment.scene);
  const frame = 'cue' in moment ? timeline.cue(`${moment.scene}.${moment.cue}`) : scene[moment.edge === 'start' ? 'from' : 'to'];
  return frame + (moment.offsetFrames ?? 0);
}

type EdgeBinding = {
  edge: TuningEdge;
  bounds?(timeline: Timeline, current: number, maxSeconds?: number): TimingBounds;
  valueAtFrame(timeline: Timeline, frame: number, current: number, maxSeconds?: number): number;
  /** For a section duration expressed in seconds, check the fill against the resolved span. */
  sectionSeconds?: boolean;
};
type TimingBounds = NonNullable<NonNullable<TuningResolvedLane['grip']>['bounds']>;

/** The clock owns the ends of this domain. Before building it we can check units and the author's grid. */
export function timingKnob(id: string, options: Pick<TuningKnob<number>, 'unit' | 'label' | 'description' | 'initial' | 'placements'> & { step?: number }) {
  if ('min' in options || 'max' in options) throw new Error(`Timing control ${id} takes its limits from the resolved span`);
  const { step } = options;
  if (step !== undefined && (!Number.isFinite(step) || step <= 0)) throw new Error(`Invalid timing grid for ${id}`);
  return defineTuningKnob(id, options, { view: 'timing', step, validate(value): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 &&
      (step === undefined || Math.abs(value / step - Math.round(value / step)) < 1e-8);
  } });
}

/** Return the legal stops on a zero-based grid within a resolved range of native units. */
export function timingBounds(min: number, max: number, step?: number): TimingBounds {
  const first = step ? Number((Math.ceil(min / step - 1e-8) * step).toPrecision(15)) : min;
  const last = step ? Number((Math.floor(max / step + 1e-8) * step).toPrecision(15)) : max;
  if (first > last) throw new Error('This timing span contains no legal stop on its grid');
  return { min: first, max: last };
}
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
