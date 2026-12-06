import { retimeTrackEvent } from '#lib/platform/tuning/models/property-retime.ts';
import { sameTuningValue } from '#lib/platform/tuning/models/tuning-values.ts';
import type { ResolvedTuning, TuningJson, TuningKnob } from '#lib/platform/tuning/models/tuning.ts';
import { tuningRange } from './review-range-audit.ts';

type Span = { from: number; end: number };
type Gesture = 'count' | 'start' | 'speed' | 'driver' | 'pin';
type Probe = { value: TuningJson; frames: number[]; gesture?: Gesture };

const center = ({from, end}: Span) => Math.floor((from + end - 1) / 2);
function grid(min: number, max: number, step?: number) {
  return [...new Set([0, 1, .5, .25, .75].map(u => {
    const travel = u * (max - min);
    return step ? Number(Math.min(max, min + Math.round(travel / step) * step).toPrecision(14)) : min + travel;
  }))];
}

/** Place marks inside the property’s appearance, where a director could actually make the edit. */
export function controlSpans(piece: ResolvedTuning<unknown>, knob: TuningKnob) {
  const lane = piece.lanes.find(l => l.id === knob.id);
  const beats = piece.beats?.filter(b => b.controls.includes(knob.id) || b.details?.includes(knob.id)) ?? [];
  const appearances = lane?.intervals.length ? lane.intervals : [{from: 0, end: piece.frames}];
  return beats.length ? beats : appearances;
}

export function sweepControl(piece: ResolvedTuning<unknown>, knob: TuningKnob) {
  const spans = controlSpans(piece, knob);
  const lane = piece.lanes.find(l => l.id === knob.id);
  const probes: Probe[] = [];
  function add(value: TuningJson, frames: number[] = [], gesture?: Gesture) {
    const existing = probes.find(probe => probe.gesture === gesture && sameTuningValue(probe.value, value));
    if (existing) existing.frames.push(...frames);
    else probes.push({value, frames, gesture});
  }
  const property = piece.propertyTracks?.find(p => p.id === knob.id);
  const cues = piece.eventTracks?.find(p => p.id === knob.id);
  const repeats = piece.actionStrips?.find(p => p.id === knob.id);
  if (property) {
    const values = property.min !== undefined && property.max !== undefined
      ? grid(property.min, property.max, property.step) : property.extremes;
    for (const span of spans) {
      const frame = Math.max(property.from, Math.min(property.end - 1, center(span)));
      for (const value of values) add(property.key(frame, value)[property.id], [frame]);
    }
  } else if (cues) {
    if (cues.driver) {
      const { min, max, step } = cues.driver;
      for (const amount of grid(min, max, step)) add({ ...cues.edits, moves: {}, amount }, [], 'driver');
    }
    for (const event of cues.events.filter(e => !cues.locked.has(e.id))) {
      const { min, max } = cues.bounds?.(event.id) ?? { min: 0, max: cues.end - cues.from - 1 };
      for (const f of grid(min, max, 1)) add(retimeTrackEvent(cues, event.id, cues.from + f).value,
        [cues.from + f, cues.from + event.frame, cues.from + Math.floor((event.frame + f) / 2)], cues.driver ? 'pin' : undefined);
    }
    // A schedule with just its locked first cue can still be directed by adding an occurrence.
    if (!probes.length && !cues.fixed && cues.end - cues.from > 1) {
      const frame = Math.max(1, center({from: 0, end: cues.end - cues.from}));
      add({...cues.edits, added: [...cues.edits.added ?? [], {id: 'audit-occurrence', frame}]}, [cues.from + frame]);
    }
  } else if (repeats) {
    const {placement, from, end} = repeats;
    const marks = (p: typeof placement) => [0, .5, 1, 1.5].map(u => from + p.at + Math.round(u * p.period)).filter(f => f < end);
    const variation = (value: typeof placement, gesture: Gesture) => add(value, [...marks(placement), ...marks(value)], gesture);
    for (const count of [0, 2, 1, 3]) variation(repeats.withCount(count), 'count');
    // The director can drag an active strip and its speed handle. Size belongs to the recipe.
    const start = from + placement.at;
    if (placement.count > 0 && start < end) {
      if (end - from > 1) for (const at of grid(0, end - from - 1, 1)) variation({...placement, at}, 'start');
      for (const frame of grid(start + 1, end, 1)) {
        const period = Math.max(1, (frame - start) / placement.count);
        if (period !== placement.period) variation({...placement, period}, 'speed');
      }
    }
  } else {
    const range = tuningRange(knob, lane);
    const values = range ? grid(range.min, range.max, range.step) : [...knob.editor.choices ?? [], ...knob.editor.extremes ?? []];
    for (const value of values) add(value);
  }
  for (const option of knob.comparison ?? []) add(option.value);
  if (!probes.length) throw new Error(`Declare reachable extremes for ${knob.label} (${knob.id})`);
  return {probes, spans};
}

/** Each exposed strip gesture must reach the visible or audible result independently. */
export function sweepGestures(piece: ResolvedTuning<unknown>, knob: TuningKnob) {
  const {probes, spans} = sweepControl(piece, knob);
  return [...new Set(probes.map(p => p.gesture))].map(gesture => ({gesture, spans, probes: probes.filter(p => p.gesture === gesture)}));
}

/** Check the resolved property across its declared one-way move, including the handoff on each exposure.
 * The close pair around each boundary distinguishes a discontinuity from fast continuous travel. */
export function checkMoveTravel(piece: ResolvedTuning<unknown>) {
  for (const property of piece.propertyTracks ?? []) {
    const travel = property.travel;
    if (!travel) continue;
    const from = Math.max(property.from, travel.from), end = Math.min(property.end, travel.end);
    const sign = travel.direction === 'increasing' ? 1 : -1;
    const scale = Math.max(1, (property.max ?? 1) - (property.min ?? 0));
    const read = (f: number) => {
      const value = property.sample(f);
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Invalid directed position for ${property.label} at ${f}`);
      return value;
    };
    let previous = read(from);
    for (let f = from + .25; f < end; f += .25) {
      const here = read(f);
      if ((here - previous) * sign < -scale * 1e-7) throw new Error(`${property.label} reverses at frame ${f} (${previous} → ${here})`);
      if (Math.abs(read(f - 1e-5) - here) > scale * .001) throw new Error(`${property.label} jumps at frame ${f}`);
      previous = here;
    }
  }
}
