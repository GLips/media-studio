import { isTuningCurve, tuningCurveAt } from './tuning-curve.ts';
import type { PoseJoint } from './pose-joint.ts';
import type { TuningCurveValue, TuningEditor, TuningJson, TuningKnob, TuningValues } from './tuning.ts';

type KnobOptions<T extends TuningJson> = Pick<TuningKnob<T>, 'label' | 'initial' | 'unit'> & Partial<Pick<TuningKnob<T>, 'placements' | 'live'>>;

/** Define a project value with the same validation and defaults as the built-ins. */
export function defineTuningKnob<T extends TuningJson>(id: string, options: KnobOptions<T>, editor: TuningEditor<T>): TuningKnob<T> {
  if (!id.trim() || !options.label.trim()) throw new Error('A tuning knob needs an ID and a label');
  if (!editor.validate(options.initial)) throw new Error(`Invalid initial value for ${id}`);
  return { id, label: options.label, initial: options.initial, unit: options.unit, placements: options.placements ?? [], live: options.live ?? 'picture', editor };
}

const exception = Symbol('range exception');
/** Document the constraint that justifies a narrow numeric range in the tuning audit. */
export function narrowRange(reason: string) {
  if (!reason.trim()) throw new Error('A narrow range needs a written reason');
  return { [exception]: true as const, reason: reason.trim() };
}
type NumberOptions = KnobOptions<number> & { min: number; max: number; step?: number; narrow?: ReturnType<typeof narrowRange> };

/** A bounded scalar. Its optional grid starts at min. */
export function numberKnob(id: string, options: NumberOptions): TuningKnob<number> {
  const { min, max, step } = options;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max || (step !== undefined && !(Number.isFinite(step) && step > 0))) {
    throw new Error(`Invalid numeric bounds for ${id}`);
  }
  return defineTuningKnob(id, options, { view: 'number', min, max, step, narrowReason: options.narrow?.reason, validate(value): value is number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return false;
    if (step === undefined) return true;
    const steps = (value - min) / step;
    return Math.abs(steps - Math.round(steps)) <= 1e-8;
  } });
}

/** Direct this joint on the picture. Bind its bounded travel with definePoseHandle. */
export function poseKnob(id: string, options: KnobOptions<number> & { joint: PoseJoint; step?: number; min?: never; max?: never }): TuningKnob<number> {
  if ('min' in options || 'max' in options) throw new Error(`Pose ${id} takes its limits from the rig joint`);
  const knob = numberKnob(id, { ...options, min: options.joint.min, max: options.joint.max });
  return { ...knob, editor: { ...knob.editor, view: 'pose' } };
}

/** Draw the rig's spring or ease response at the current setting. Progress runs from 0 to 1;
 * return displacement in units of the nominal travel (overshoot can exceed 1). */
export function feelKnob(id: string, options: NumberOptions & { sample: (value: number, progress: number, values: TuningValues) => number }): TuningKnob<number> {
  const knob = numberKnob(id, options);
  return { ...knob, editor: { ...knob.editor, view: 'feel', response: options.sample } };
}

/** A choice among stable scalar keys. A named preset can carry an entire set of knob values. */
export function choiceKnob<const T extends string | boolean | number>(id: string, options: KnobOptions<NoInfer<T>> & { choices: readonly T[] }): TuningKnob<T> {
  const choices = options.choices;
  if (new Set(choices).size !== choices.length || choices.some(value => typeof value === 'number' && !Number.isFinite(value))) {
    throw new Error(`Invalid choices for ${id}`);
  }
  return defineTuningKnob(id, options, { view: 'choice', choices, validate: (value): value is T => choices.some(choice => choice === value) });
}

/** A progress curve, initially the author's ease or an explicit cubic. */
export function curveKnob(id: string, options: KnobOptions<TuningCurveValue> & { original?: (progress: number) => number }): TuningKnob<TuningCurveValue> {
  const original = options.original;
  return defineTuningKnob(id, options, { view: 'curve', validate: isTuningCurve,
    extremes: [{ x1: 0, y1: 1, x2: 0, y2: 1 }, { x1: 1, y1: 0, x2: 1, y2: 0 }],
    response: original && ((value, progress) => tuningCurveAt(value, progress, original)),
  });
}

/** One director-facing value drives a project-defined bundle of visual, motion or sound settings. */
export function macroKnob<T>(id: string, options: NumberOptions & { map: (value: number) => T }) {
  return { ...numberKnob(id, options), map: options.map };
}
