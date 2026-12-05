import { numberKnob } from './tuning-knobs.ts';
import type { TuningKnob } from './tuning.ts';

/** A scalar directed by dragging a named beat on the performance lane. Keep its native units and stable id across rounds. */
export function beatKnob(id: string, options: Parameters<typeof numberKnob>[1]): TuningKnob<number> {
  const knob = numberKnob(id, options);
  return { ...knob, editor: { ...knob.editor, view: 'beat' } };
}

/** Bind one marker's inverse. Convert an absolute candidate frame to the control's own units
 * (seconds since a trigger, a fraction of a fall, etc). The editor enforces its bounds and grid. */
export function beatDrag(knob: TuningKnob<number>, valueAtFrame: (desired: number) => number) {
  const { min, max, step } = knob.editor;
  if (min === undefined || max === undefined) throw new Error(`Beat ${knob.label} needs a bounded numeric domain`);
  return { knob: knob.id, valueAtFrame(frame: number) {
    const raw = valueAtFrame(Math.round(frame));
    const bounded = Math.min(max, Math.max(min, raw));
    const ticks = step && Math.min(Math.floor((max - min) / step + 1e-8), Math.round((bounded - min) / step));
    const value = step && ticks !== undefined ? Number((min + ticks * step).toPrecision(15)) : bounded;
    if (!Number.isFinite(raw) || !knob.editor.validate(value)) throw new Error(`Invalid beat inverse for ${knob.label}`);
    return value;
  } };
}

export type PerformanceBeat = { id: string; label: string; frame: number; drag?: ReturnType<typeof beatDrag> };
type CauseCurve = { label: string; unit?: string; min: number; max: number; sample: (frame: number) => number };
type Performance = { id: string; label: string; beats: readonly PerformanceBeat[]; curve?: CauseCurve };
export type PerformanceLane = Performance & { curve?: CauseCurve & { points: readonly { frame: number; value: number }[] } };

/** Declare beats in causal order on the resolved candidate clock. Consecutive beats may share a frame.
 * Supply the physical driver's actual sample function and a fixed drawing range in its own units.
 * Each beat gets an exact sample, including on a long passage whose connecting line is decimated. */
export function performanceLane({id, label, beats, curve}: Performance): PerformanceLane {
  if (!id.trim() || !label.trim() || !beats.length) throw new Error('A performance needs an id, a label and beats');
  let previous = -1;
  const ids = new Set<string>();
  for (const beat of beats) {
    if (!beat.id.trim() || !beat.label.trim() || ids.has(beat.id)) throw new Error(`Invalid or repeated beat in ${label}: ${beat.id}`);
    if (!Number.isSafeInteger(beat.frame) || beat.frame < 0 || beat.frame < previous) throw new Error(`Beat ${beat.label} is outside causal frame order in ${label}`);
    ids.add(beat.id);
    previous = beat.frame;
  }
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
