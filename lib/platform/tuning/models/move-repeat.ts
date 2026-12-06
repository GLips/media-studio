import { defineTuningKnob } from './tuning-knobs.ts';
import type { PropertySpan } from './move-property.ts';
import type { TuningJson, TuningPlacement, TuningValues } from './tuning.ts';

export type ActionPlacement = { at: number; count: number; period: number; size: number; };
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
function validAction(v: TuningJson): v is ActionPlacement {
  if (!v || typeof v !== 'object' || !('at' in v) || !('count' in v) || !('period' in v) || !('size' in v)) return false;
  if (Object.keys(v).length !== 4) return false;
  return finite(v.at) && Number.isSafeInteger(v.at) && v.at >= 0 &&
    finite(v.count) && Number.isSafeInteger(v.count) && v.count >= 0 &&
    finite(v.period) && v.period >= 1 && finite(v.size) && v.size >= 0 && Number.isFinite(v.at + v.count*v.period);
}

/** Visible length of all strokes and their authored return. */
export function repeatSpanFrames(placement: ActionPlacement, tailFrames = 0) {
  return placement.count ? placement.count * placement.period + tailFrames : 0;
}

/** Edit the placement of a recipe made from moves. The recipe owns its goals. */
export function repeatControl(id: string, options: {
  label: string; description?: string; definition?: string; initial: ActionPlacement;
  writes: readonly string[]; placements?: readonly TuningPlacement[]; tailFrames?: number;
}) {
  const writes = new Set(options.writes);
  if (!writes.size || writes.size !== options.writes.length) throw new Error('Declare the distinct properties moved by this repeat');
  const knob = defineTuningKnob<ActionPlacement>(id, options, {view: 'strip', validate: validAction,
    extremes: [{...options.initial, count: 0}, {...options.initial, count: 2}]});
  return {...knob, definition: options.definition ?? id, writes: options.writes, tailFrames: options.tailFrames ?? 0};
}

export type BoundAction = PropertySpan & {withCount(count: number): ActionPlacement; id: string; definition?: string; label: string; writes: readonly string[]; placement: ActionPlacement; tailFrames: number};
/** Resolve the strip on its sampled appearance. Set repeatUntil to an absolute frame to fit newly requested
 * repetitions before a physical deadline, e.g. a hand releasing its prop. Direct period edits stay exact. */
export function bindRepeat(strip: Pick<BoundAction,'id'|'definition'|'label'|'writes'|'tailFrames'> & {initial?: ActionPlacement}, values: TuningValues, spec: PropertySpan & {tailFrames?: number; repeatUntil?: number}): BoundAction {
  const placement = values[strip.id];
  if (!validAction(placement)) throw new Error('Invalid action placement for ' + strip.id);
  const withCount = (count: number) => {
    // Start repetitions of a one-exposure accent at the author's normal cadence.
    if (count <= 1 || count <= placement.count) return { ...placement, count };
    const cadence = placement.period < 2 ? Math.max(2, strip.initial?.period ?? 2) : placement.period;
    const available = (spec.repeatUntil ?? Infinity) - (spec.from + placement.at);
    const period = Math.min(cadence, Math.max(2, Math.floor(available / count)));
    return { ...placement, count, period };
  };
  return { ...spec, id: strip.id, definition:strip.definition ?? strip.id, label: strip.label, writes: strip.writes, placement,
    withCount, tailFrames: spec.tailFrames ?? strip.tailFrames };
}
