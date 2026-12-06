import type { ResolvedTuning, TuningJson, TuningKnob, TuningPoint, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { ContactEvidence } from '#lib/platform/tuning/models/rig.ts';

const xy = (p: TuningPoint) => [p.x, p.y];

function checkFinite(numbers: readonly number[], where: string) {
  if (numbers.some(n => !Number.isFinite(n))) throw new Error(`Non-finite tuning output at ${where}`);
}

function checkClock(resolved: ResolvedTuning<unknown>, id: string) {
  const {fps, frames, lanes, tracks, magnets} = resolved;
  if (!(Number.isSafeInteger(frames) && frames > 0 && Number.isFinite(fps) && fps > 0)) throw new Error(`Invalid clock for ${id}`);
  for (const lane of lanes) {
    if (lane.grip) checkFinite([lane.grip.frame], lane.id);
    checkFinite(lane.curve?.flatMap(p => [p.frame, p.value]) ?? [], lane.id);
  }
  for (const span of [...lanes, ...(tracks ?? [])].flatMap(l => l.intervals)) checkFinite([span.from, span.end], id);
  checkFinite(magnets.map(m => m.frame), id);
}

function sampleNumbers(v: TuningJson): number[] {
  if (typeof v === 'number') return [v];
  return v && typeof v === 'object' ? Object.values(v).flatMap(sampleNumbers) : [];
}

/** Sample the exposed model, response and projectors on each exposure where the control acts.
 * A reported broken contact is a drawable sketch and passes. Invalid coordinates fail. */
export function sampleTuningExtreme(resolved: ResolvedTuning<unknown>, knob: TuningKnob, values: TuningValues) {
  const { lanes, frames } = resolved;
  const examples = new Map<string, { id: string; label: string; frame: number; evidence?: ContactEvidence }>();
  checkClock(resolved, knob.id);
  const targets = knob.placements.flatMap(p => p.target ?? []);
  const prop = resolved.propertyTracks?.find(p => p.id === knob.id);
  let traced = false;
  const intervals = prop ? [prop] : lanes.find(lane => lane.id === knob.id)?.intervals;
  for (const span of intervals?.length ? intervals : [{from: 0, end: frames}]) {
    const start = Math.min(frames - 1, Math.max(0, span.from));
    const end = Math.min(frames, Math.max(start + 1, span.end));
    for (let frame = start; frame < end; frame++) {
      const where = `${knob.id} at frame ${frame}`;
      checkFinite(resolved.samplePose?.(frame) ?? [], `${where}.pose`);
      if (prop) checkFinite([...sampleNumbers(prop.base(frame)),...sampleNumbers(prop.sample(frame)), prop.clock.toLocal(frame)], where);
      for (const broken of resolved.breakages?.(frame) ?? []) {
        checkFinite(xy(broken.at), where);
        if (broken.evidence) checkFinite([...xy(broken.evidence.requested), ...xy(broken.evidence.achieved)], where);
        const {id, label, evidence} = broken;
        if (!examples.has(id)) examples.set(id, {id, label, frame, evidence});
      }
      for (const grip of resolved.grips(frame)) {
        checkFinite([...xy(grip.at), ...(grip.guide?.flatMap(xy) ?? [])], where);
        if (!traced && prop?.guide && grip.knob === prop.id) {
          checkFinite(prop.guide(frame).flatMap(xy), where);
          traced = true;
        }
      }
      for (const target of targets) {
        const r = resolved.region(target, frame);
        if (r) checkFinite([...xy(r), r.width, r.height], where);
      }
      const progress = (frame - start) / Math.max(1, end - start - 1);
      if (knob.editor.response) checkFinite([knob.editor.response(values[knob.id], progress, values)], where);
    }
  }
  return [...examples.values()];
}
