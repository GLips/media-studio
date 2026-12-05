import { isTuningCurve } from './tuning-curve.ts';
import type { TuningCurveValue, TuningEditor, TuningJson, TuningKnob } from './tuning.ts';

type KnobOptions<T extends TuningJson> = Pick<TuningKnob<T>, 'label' | 'initial' | 'unit'> & Partial<Pick<TuningKnob<T>, 'placements' | 'live'>>;

/** Define a project value with the same validation and defaults as the built-ins. */
export function defineTuningKnob<T extends TuningJson>(id: string, options: KnobOptions<T>, editor: TuningEditor<T>): TuningKnob<T> {
  if (!id.trim() || !options.label.trim()) throw new Error('A tuning knob needs an ID and a label');
  if (!editor.validate(options.initial)) throw new Error(`Invalid initial value for ${id}`);
  return { id, label: options.label, initial: options.initial, unit: options.unit, placements: options.placements ?? [], live: options.live ?? 'picture', editor };
}

type NumberOptions = KnobOptions<number> & { min: number; max: number; step?: number };

/** A bounded scalar. Its optional grid starts at min. */
export function numberKnob(id: string, options: NumberOptions): TuningKnob<number> {
  const { min, max, step } = options;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max || (step !== undefined && !(Number.isFinite(step) && step > 0))) {
    throw new Error(`Invalid numeric bounds for ${id}`);
  }
  return defineTuningKnob(id, options, { view: 'number', min, max, step, validate(value): value is number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return false;
    if (step === undefined) return true;
    const steps = (value - min) / step;
    return Math.abs(steps - Math.round(steps)) <= 1e-8;
  } });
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
export function curveKnob(id: string, options: KnobOptions<TuningCurveValue>): TuningKnob<TuningCurveValue> {
  return defineTuningKnob(id, options, { view: 'curve', validate: isTuningCurve });
}

/** One director-facing value drives a project-defined bundle of visual, motion or sound settings. */
export function macroKnob<T>(id: string, options: NumberOptions & { map: (value: number) => T }) {
  return { ...numberKnob(id, options), map: options.map };
}
