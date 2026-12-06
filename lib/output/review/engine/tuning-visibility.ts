import type { AuditReadback } from '#lib/output/render/engine/tuning-audit-frames.ts';
import type { ResolvedTuning, Tuning, TuningJson, TuningKnob, TuningSubject, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { sameTuningValue } from '#lib/platform/tuning/models/tuning-values.ts';
import { controlSpans, sweepControl } from './tuning-sweep.ts';

type Span = {from: number; end: number};

/** Share of the actual preview whose strongest RGB channel changed by at least 16 levels.
 * Suppress isolated antialiasing noise and changes too faint to read in the director's picture. */
export function pictureChange(a: Buffer, b: Buffer) {
  if (!a.length || a.length !== b.length || a.length % 3) throw new Error('Mismatched tuning readback');
  let changed = 0;
  for (let i = 0; i < a.length; i += 3) {
    const delta = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (delta >= 16) changed++;
  }
  return changed / (a.length / 3);
}

/** Peak 20 ms RMS difference of decoded, time-aligned 8 kHz mono PCM, in full-scale units. */
export function soundChange(a: Buffer, b: Buffer) {
  const samples = Math.max(a.length, b.length) / 2;
  let peak = 0;
  for (let i = 0; i < samples; i += 160) {
    let power = 0;
    const end = Math.min(samples, i + 160);
    for (let j = i; j < end; j++) {
      const delta = (2 * j < a.length ? a.readInt16LE(2 * j) : 0) - (2 * j < b.length ? b.readInt16LE(2 * j) : 0);
      power += (delta / 32768) ** 2;
    }
    peak = Math.max(peak, Math.sqrt(power / (end - i)));
  }
  return peak;
}

function auditionFrames(spans: readonly Span[], marks: readonly number[], end: number) {
  const frames = [...marks];
  for (const {from, end: stop} of spans) {
    for (const fraction of [.5, .25, .75, 0, 1]) frames.push(Math.round(from + (stop - from - 1) * fraction));
  }
  return [...new Set(frames.filter(f => Number.isSafeInteger(f) && f >= 0 && f < end))].toSorted((a,b) => a - b);
}

type VisibleEffect = {kind: 'picture' | 'sound'; frame: number; difference: number};
type Baseline = {values: TuningValues; piece: ResolvedTuning<unknown>; pixels: Map<number, Buffer>};
type Sweep = ReturnType<typeof sweepControl>;

// A hold can look identical throughout its own beat. Its visible effect arrives at the next action.
function movedBeatFrames(before: ResolvedTuning<unknown>, after: ResolvedTuning<unknown>) {
  const original = new Map(before.beats?.map(b => [b.id, b]));
  const moved = [];
  for (const beat of after.beats ?? []) {
    const prior = original.get(beat.id);
    original.delete(beat.id);
    if (prior?.from === beat.from && prior.end === beat.end) continue;
    if (prior) moved.push(prior);
    moved.push(beat);
  }
  return [...moved, ...original.values()].map(b => Math.floor((b.from + b.end - 1) / 2));
}

function candidatePass(tuning: Tuning<unknown>, subject: TuningSubject, knob: TuningKnob, origin: Baseline, spans: Sweep['spans'], probe: {value: TuningJson; frames: number[]}) {
  const values = {...origin.values, [knob.id]: probe.value};
  const candidate = tuning.resolve(subject, values);
  const focus = knob.editor.view === 'property' && probe.frames.length ? [] : [...spans, ...controlSpans(candidate, knob)];
  const marks = [...probe.frames, ...movedBeatFrames(origin.piece, candidate)];
  const frames = auditionFrames(focus, marks, Math.min(candidate.frames, origin.piece.frames));
  return {values, candidate, frames};
}

/** Every gesture will compare its first variation. Draw those baseline exposures in one page
 * per take; later variations may ask for additional frames only if the first was imperceptible. */
export function referenceFrames(tuning: Tuning<unknown>, subject: TuningSubject, knob: TuningKnob, origin: Baseline, sweep: Sweep) {
  const first = sweep.probes.find(p => !sameTuningValue(p.value, origin.values[knob.id]));
  return first ? candidatePass(tuning, subject, knob, origin, sweep.spans, first).frames : [];
}

/** A successful control needs a difference in rendered output. A track or pose difference alone cannot pass. */
export async function visibleControl(reader: AuditReadback, tuning: Tuning<unknown>, subject: TuningSubject, knob: TuningKnob, origin: Baseline, sweep = sweepControl(origin.piece, knob)) {
  let best: VisibleEffect = {kind: 'picture', frame: 0, difference: 0};
  const listens: {values: TuningValues; span: Span; frames: number; fps: number}[] = [];
  for (const probe of sweep.probes) {
    if (sameTuningValue(probe.value, origin.values[knob.id])) continue;
    const {candidate, values, frames} = candidatePass(tuning, subject, knob, origin, sweep.spans, probe);
    if (!frames.length) continue;
    const missing = frames.filter(f => !origin.pixels.has(f));
    // oxlint-disable-next-line no-await-in-loop -- all pictures share one render browser
    if (missing.length) for (const [f, rgb] of await reader.pictures(origin.values, missing)) origin.pixels.set(f, rgb);
    // oxlint-disable-next-line no-await-in-loop -- stop as soon as a variation is perceptible
    const pictures = await reader.pictures(values, frames);
    for (const frame of frames) {
      const difference = pictureChange(origin.pixels.get(frame)!, pictures.get(frame)!);
      if (difference > best.difference) best = {kind: 'picture', frame, difference};
    }
    if (best.difference >= .0003) return best;
    if (subject.kind === 'video') listens.push({values, frames: candidate.frames, fps: candidate.fps,
      span: {from: frames[0], end: frames.at(-1)! + 1}});
  }
  // An audio-only control can alter gain or timbre while every visible cue stays in place.
  for (const listen of listens) {
    const {span} = listen;
    // oxlint-disable-next-line no-await-in-loop -- reuse the original mix over identical intervals
    const a = await reader.sound(origin.values, span, origin.piece.fps, origin.piece.frames);
    // oxlint-disable-next-line no-await-in-loop -- stop at the first audible difference
    const b = await reader.sound(listen.values, span, listen.fps, listen.frames);
    const difference = soundChange(a, b);
    if (difference >= .005) return {kind: 'sound' as const, frame: span.from, difference};
  }
  return undefined;
}
