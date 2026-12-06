import type { PoseJoint } from './pose-joint.ts';
import type { TuningJson, TuningPoint } from './tuning.ts';

/** A property's native values, travel and interpolation. Projects may supply their own domain. */
export type PropertyDomain<T extends TuningJson> = {
  validate(value: TuningJson): value is T;
  mix(a: T, b: T, share: number): T;
  add?(value: T, delta: T): T;
  extremes: readonly T[];
  /** Optional scalar graph channels for a compound or discrete value, in the property's native units. */
  channels?: readonly {label:string; min:number; max:number; read(value:T):number}[];
  min?: number; max?: number; step?: number; unit?: string;
  joint?: PoseJoint; discrete?: boolean; narrowReason?: string;
};

/** Numeric property domain in its owner's units. The grid is an editing aid; physical samples can be fractional. */
export function numberDomain(options: {min: number; max: number; step?: number; unit?: string; narrowReason?: string}): PropertyDomain<number> {
  const {min, max, step} = options;
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min || (step !== undefined && !(Number.isFinite(step) && step > 0))) {
    throw new Error('A property needs finite ordered bounds and a positive editing step');
  }
  return { ...options, extremes: [min, max], validate: (n): n is number => typeof n === 'number' && n >= min && n <= max,
    add: (a,b) => a+b, mix: (a, b, u) => a + (b - a) * u };
}

/** Inherit the entire sketch range of a rig joint. */
export function jointDomain(joint: PoseJoint, unit = '°'): PropertyDomain<number> {
  return { ...numberDomain({min: joint.min, max: joint.max, unit, step: 1}), joint };
}

/** A plant, placement or aim point inside the document in its native pixels. */
export function pointDomain({width, height}: {width: number; height: number}): PropertyDomain<TuningPoint> {
  const x = numberDomain({min: 0, max: width}), y = numberDomain({min: 0, max: height});
  return {
    validate: (p): p is TuningPoint => !!p && typeof p === 'object' && 'x' in p && 'y' in p && x.validate(p.x) && y.validate(p.y),
    channels: [{label:'X',min:0,max:width,read:p => p.x}, {label:'Y',min:0,max:height,read:p => p.y}],
    extremes: [{x: 0, y: 0}, {x: width, y: height}, {x: 0, y: height}, {x: width, y: 0}],
    add: (a,b) => ({x:a.x+b.x, y:a.y+b.y}),
    mix: (a, b, u) => ({x: x.mix(a.x, b.x, u), y: y.mix(a.y, b.y, u)}), unit: 'px',
  };
}

/** A stepped key switches to one of the object's named values. */
export function choiceDomain<const T extends string | number | boolean>(choices: readonly T[]): PropertyDomain<T> {
  if (!choices.length || new Set(choices).size !== choices.length) throw new Error('A choice property needs distinct choices');
  return { validate: (v): v is T => choices.some(choice => choice === v), extremes: choices, discrete: true,
    channels: [{label:'Choice', min:0, max:Math.max(1,choices.length-1), read:value => choices.indexOf(value)}],
    mix: (a, b, u) => u >= 1 ? b : a };
}
