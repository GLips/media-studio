import { defineTuningKnob } from './tuning-knobs.ts';
import type { PropertySpan } from './property-track.ts';
import type { TuningJson, TuningPlacement, TuningValues } from './tuning.ts';

export type ActionPlacement = { at: number; count: number; period: number; size: number; order?: number; mode?: 'add' | 'replace'; weight?: number; trim?: number };
export type ActionExposure = ActionPlacement & { localFrame: number; elapsed: number; tail: boolean };
type Output<K extends string, V extends TuningJson> = Readonly<Record<K,V>>;
type Stroke<K extends string, V extends TuningJson> = (phase: number, size: number, exposure: ActionExposure) => Output<K,V>;
type StripSpec<K extends string, V extends TuningJson> = {
  label: string; description?: string; definition?: string; initial: ActionPlacement; writes: readonly K[]; placements?: readonly TuningPlacement[];
  tailFrames?: number; sample: Stroke<K,V>; accepts?(sample: Output<K,V>): boolean;
};
function finiteSample(value: TuningJson): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'object' && Object.values(value).every(finiteSample);
}
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
function validAction(v: TuningJson): v is ActionPlacement {
  if (!v || typeof v !== 'object' || !('count' in v) || !('at' in v)) return false;
  return finite(v.at) && Number.isSafeInteger(v.at) && v.at >= 0 &&
    'count' in v && finite(v.count) && Number.isSafeInteger(v.count) && v.count >= 0 &&
    (!('order' in v) || (finite(v.order) && Number.isSafeInteger(v.order))) &&
    (!('trim' in v) || (finite(v.trim) && Number.isSafeInteger(v.trim) && v.trim >= 0)) &&
    (!('mode' in v) || v.mode === 'add' || v.mode === 'replace') &&
    (!('weight' in v) || (finite(v.weight) && v.weight >= 0 && v.weight <= 1)) &&
    'period' in v && finite(v.period) && v.period >= 1 && 'size' in v && finite(v.size) && v.size >= 0 && Number.isFinite(v.at + v.count*v.period);
}

/** Visible length including the authored return, optionally clipped at a strip-local frame. */
export function actionSpanFrames(placement: ActionPlacement, tailFrames = 0) {
  return placement.count ? Math.min(placement.trim ?? Infinity,placement.count*placement.period+tailFrames) : 0;
}

/** A reusable, masked stroke. Numeric strokes rest at zero. A custom stroke supplies each leaf's native rest value. */
export function actionStrip<const K extends string>(id: string, options: StripSpec<K,number>): ReturnType<typeof defineStrip<K,number>>;
export function actionStrip<const K extends string, V extends TuningJson>(id: string, options: StripSpec<K,V> & {rest: Output<K,V>}): ReturnType<typeof defineStrip<K,V>>;
export function actionStrip<K extends string,V extends TuningJson>(id: string, options: StripSpec<K,V> & {rest?: Output<K,V>}) {
  // SAFETY: the overload without explicit rest accepts only numeric samples.
  const rest = options.rest ?? Object.fromEntries(options.writes.map(key => [key,0])) as Output<K,V>;
  return defineStrip(id,options,rest,options.rest === undefined);
}
function defineStrip<K extends string,V extends TuningJson>(id: string, options: StripSpec<K,V>, rest: Output<K,V>, numericOnly = false) {
  const writes = new Set(options.writes);
  if (!writes.size || writes.size !== options.writes.length) throw new Error('An action needs a nonempty distinct mask');
  const knob = defineTuningKnob<ActionPlacement>(id, options, {view: 'strip', validate: validAction,
    extremes: [{...options.initial, count: 0}, {...options.initial, count: 2}]});
  const withinMask = (out: Output<K,V>) => Object.keys(out).length === writes.size && options.writes.every(k =>
    Object.hasOwn(out,k) && (numericOnly ? finite(out[k]) : finiteSample(out[k]))) && (options.accepts?.(out) ?? true);
  if (!withinMask(rest)) throw new Error('Invalid rest values for action mask ' + id);
  function sample(value: ActionPlacement, localFrame: number, override?: {tailFrames?: number; sample?: Stroke<K,V>}): Output<K,V> {
    const elapsed = localFrame - value.at, length = value.period * value.count;
    if (elapsed < 0 || elapsed >= actionSpanFrames(value,override?.tailFrames ?? options.tailFrames)) return rest;
    const tail = elapsed >= length, phase = tail ? 1 : (elapsed % value.period) / value.period;
    const out = (override?.sample ?? options.sample)(phase, value.size, {...value, localFrame, elapsed, tail});
    if (!withinMask(out)) {
      throw new Error('Action ' + id + ' wrote outside its mask or produced an invalid sample');
    }
    return out;
  }
  return {...knob, definition: options.definition ?? id, writes: options.writes, tailFrames: options.tailFrames ?? 0, sample};
}

export type BoundAction = PropertySpan & {withCount(count: number): ActionPlacement; id: string; definition?: string; label: string; writes: readonly string[]; placement: ActionPlacement; tailFrames: number};
/** Resolve the strip on its sampled appearance. Set repeatUntil to an absolute frame to fit newly requested
 * repetitions before a physical deadline, e.g. a hand releasing its prop. Direct period edits stay exact. */
export function bindActionStrip(strip: Pick<BoundAction,'id'|'definition'|'label'|'writes'|'tailFrames'> & {initial?: ActionPlacement}, values: TuningValues, spec: PropertySpan & {tailFrames?: number; repeatUntil?: number}): BoundAction {
  const placement = values[strip.id];
  if (!validAction(placement)) throw new Error('Invalid action placement for ' + strip.id);
  const withCount = (count: number) => {
    // A single-exposure gesture has no visible return stroke. Start repetitions at the author's normal cadence.
    if (count <= 1 || count <= placement.count) return { ...placement, count };
    const cadence = placement.period < 2 ? Math.max(2, strip.initial?.period ?? 2) : placement.period;
    const available = (spec.repeatUntil ?? Infinity) - (spec.from + placement.at);
    const period = Math.min(cadence, Math.max(2, Math.floor(available / count)));
    return { ...placement, count, period };
  };
  return { ...spec, id: strip.id, definition:strip.definition ?? strip.id, label: strip.label, writes: strip.writes, placement,
    withCount, tailFrames: spec.tailFrames ?? strip.tailFrames };
}
