import { defineTuningKnob } from './tuning-knobs.ts';
import type { TuningKnob } from './tuning.ts';

type BeatOptions = Pick<TuningKnob<number>, 'label' | 'initial' | 'unit'> &
  Partial<Pick<TuningKnob<number>, 'placements' | 'live'>> & { step?: number; min?: never; max?: never };

/** Drag a beat in its native units. The lane determines its travel from the other beats on that take. */
export function beatKnob(id: string, options: BeatOptions): TuningKnob<number> {
  const { step } = options;
  if ('min' in options || 'max' in options || (step !== undefined && !(Number.isFinite(step) && step > 0))) {
    throw new Error(`Beat ${id} takes its range from the lane and an optional positive grid step`);
  }
  return defineTuningKnob(id, options, { view: 'beat', step, validate: (value): value is number =>
    typeof value === 'number' && Number.isFinite(value) && (!step || Math.abs(value / step - Math.round(value / step)) < 1e-8) });
}

type BeatStop = { frame: number; label: string };
type BeatDrag = { knob: string; valueAtFrame(frame: number): number; rippleTo?: string; limits?: { min: BeatStop; max?: BeatStop } };

/** Convert an absolute frame to the director’s units. Name a later landmark with rippleTo when intervening beats can follow this one. */
export function beatDrag(knob: TuningKnob<number>, inverse: (frame: number) => number, options?: { rippleTo: string }): BeatDrag {
  return { knob: knob.id, rippleTo: options?.rippleTo, valueAtFrame(frame: number) {
    const raw = inverse(Math.round(frame)), step = knob.editor.step;
    const value = step ? Number((Math.round(raw / step) * step).toPrecision(15)) : raw;
    if (!knob.editor.validate(value)) throw new Error(`Invalid beat inverse for ${knob.label}`);
    return value;
  } };
}

export type PerformanceBeat = { id: string; label: string; frame: number; gap?: number; drag?: BeatDrag };
type CauseCurve = { label: string; unit?: string; min: number; max: number; sample: (frame: number) => number };
type Performance = { id: string; label: string; beats: readonly PerformanceBeat[]; curve?: CauseCurve };
export type PerformanceLane = Performance & { curve?: CauseCurve & { points: readonly { frame: number; value: number }[] } };

function bindToNeighbours(beat: PerformanceBeat, i: number, beats: readonly PerformanceBeat[]): PerformanceBeat {
  const {drag} = beat;
  if (!drag) return beat;
  const previous = beats[i - 1];
  const stopIndex = drag.rippleTo ? beats.findIndex(b => b.id === drag.rippleTo) : i + 1;
  if (stopIndex <= i) throw new Error(`Beat ${beat.label} needs a later ripple landmark, got ${drag.rippleTo}`);
  const stop = beats[stopIndex];
  const reserve = beats.slice(i + 1, stopIndex + 1).reduce((sum, b) => sum + (b.gap ?? 0), 0);
  const min = { frame: (previous?.frame ?? 0) + (beat.gap ?? 0), label: previous ? `After ${previous.label}` : 'Start of the shot' };
  const max = stop && { frame: stop.frame - reserve, label: `Before ${stop.label}` };
  return { ...beat, drag: { ...drag, limits: {min, max}, valueAtFrame: frame =>
    drag.valueAtFrame(Math.max(min.frame, Math.min(max?.frame ?? Infinity, frame))) } };
}

/** Declare beats in causal order on the resolved candidate clock. Consecutive beats may share a frame.
 * Supply the physical driver's actual sample function and a fixed drawing range in its own units.
 * Each beat gets an exact sample, including on a long passage whose connecting line is decimated. */
export function performanceLane({id, label, beats: authored, curve}: Performance): PerformanceLane {
  if (!id.trim() || !label.trim() || !authored.length) throw new Error('A performance needs an id, a label and beats');
  let previous = -1;
  const ids = new Set<string>();
  for (const beat of authored) {
    if (!beat.id.trim() || !beat.label.trim() || ids.has(beat.id)) throw new Error(`Invalid or repeated beat in ${label}: ${beat.id}`);
    if (!Number.isSafeInteger(beat.frame) || beat.frame < 0 || beat.frame < previous + (beat.gap ?? 0) || !Number.isSafeInteger(beat.gap ?? 0) || (beat.gap ?? 0) < 0) throw new Error(`Beat ${beat.label} is outside causal frame order in ${label}`);
    ids.add(beat.id);
    previous = beat.frame;
  }
  const beats = authored.map(bindToNeighbours);
  if (!curve) return { id, label, beats };
  if (!curve.label.trim() || !Number.isFinite(curve.min) || !Number.isFinite(curve.max) || curve.min >= curve.max) throw new Error(`Invalid curve range in ${label}`);
  const frames = new Set(beats.map(beat => beat.frame));
  const first = beats[0].frame, last = beats[beats.length - 1].frame, stride = Math.max(1, Math.ceil((last - first) / 256));
  for (let frame = first; frame < last; frame += stride) frames.add(frame);
  const points = [...frames].toSorted((a, b) => a - b).map(frame => {
    const value = curve.sample(frame);
    if (!Number.isFinite(value)) throw new Error(`Invalid ${curve.label} sample at frame ${frame}`);
    return { frame, value };
  });
  return { id, label, beats, curve: { ...curve, points } };
}

/** Check marker bindings against the candidate a director can actually edit. */
export function checkPerformanceBindings(knobs: readonly TuningKnob[], performances: readonly PerformanceLane[], frames: number) {
  const declared = new Set(knobs.map(knob => knob.id)), bound = new Set<string>(), ids = new Set<string>();
  for (const lane of performances) {
    if (ids.has(lane.id)) throw new Error(`Duplicate performance lane: ${lane.id}`);
    ids.add(lane.id);
    for (const {label, frame, drag} of lane.beats) {
      if (frame >= frames) throw new Error(`Beat ${label} at frame ${frame} lies beyond this cut`);
      if (!drag) continue;
      if (!declared.has(drag.knob)) throw new Error(`Beat ${label} directs undeclared control ${drag.knob}`);
      bound.add(drag.knob);
    }
  }
  for (const knob of knobs) {
    if (knob.editor.view === 'beat' && !bound.has(knob.id)) throw new Error(`Beat control ${knob.id} needs a draggable performance marker`);
  }
}
