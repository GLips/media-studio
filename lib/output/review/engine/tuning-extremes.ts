import type { ResolvedTuning, TuningKnob, TuningPoint, TuningValues } from '#lib/platform/tuning/models/tuning.ts';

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

/** Sample the exposed model, response and projectors on each exposure where the control acts.
 * A reported broken contact is a drawable sketch and passes. Invalid coordinates fail. */
export function sampleTuningExtreme(resolved: ResolvedTuning<unknown>, knob: TuningKnob, values: TuningValues) {
  const { lanes, frames, performances } = resolved;
  checkClock(resolved, knob.id);
  const targets = knob.placements.flatMap(p => p.target ?? []);
  const intervals = lanes.find(lane => lane.id === knob.id)?.intervals;
  for (const span of intervals?.length ? intervals : [{from: 0, end: frames}]) {
    const start = Math.min(frames - 1, Math.max(0, span.from));
    const end = Math.min(frames, Math.max(start + 1, span.end));
    for (let frame = start; frame < end; frame++) {
      const where = `${knob.id} at frame ${frame}`;
      checkFinite(resolved.samplePose?.(frame) ?? [], `${where}.pose`);
      checkFinite(resolved.breakages?.(frame).flatMap(b => xy(b.at)) ?? [], where);
      for (const grip of resolved.grips(frame)) checkFinite([...xy(grip.at), ...(grip.guide?.flatMap(xy) ?? [])], where);
      for (const target of targets) {
        const r = resolved.region(target, frame);
        if (r) checkFinite([...xy(r), r.width, r.height], where);
      }
      const progress = (frame - start) / Math.max(1, end - start - 1);
      if (knob.editor.response) checkFinite([knob.editor.response(values[knob.id], progress, values)], where);
      for (const p of performances ?? []) {
        if (p.curve && frame >= p.beats[0].frame && frame <= p.beats[p.beats.length - 1].frame) checkFinite([p.curve.sample(frame)], where);
      }
    }
  }
}
