import { defineTuningGizmo } from './tuning-gizmo.ts';
import type { ResolvedTuning, TuningResolvedLane, TuningCanvasGrip, TuningKnob, TuningPoint, TuningValues } from './tuning.ts';

type Stop = { at: TuningPoint; value: number };

function nearestOnPath(stops: readonly Stop[], to: TuningPoint, current: number, aspect: number) {
  let nearest = current, distance = Infinity;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1], b = stops[i];
    const dx = (b.at.x - a.at.x) * aspect, dy = b.at.y - a.at.y;
    const x = (to.x - a.at.x) * aspect, y = to.y - a.at.y;
    const length2 = dx * dx + dy * dy;
    if (length2 === 0) continue;
    const t = Math.max(0, Math.min(1, (x * dx + y * dy) / length2));
    const d = (x - t * dx) ** 2 + (y - t * dy) ** 2;
    const value = a.value + t * (b.value - a.value);
    if (d < distance || (d === distance && Math.abs(value - current) < Math.abs(nearest - current))) {
      nearest = value;
      distance = d;
    }
  }
  return nearest;
}

/** Bind a scalar joint to its path on the shot. Project the joint at each value into normalized
 * picture coordinates, using the rig's 2D transform or its 3D camera. Return null on inactive frames.
 * aspect is the shot's width divided by height; it sets the distance metric during a drag. */
export function definePoseHandle(knob: TuningKnob<number>, values: TuningValues, spec: {
  target: string; label?: string; aspect?: number; audition?: TuningCanvasGrip['audition'];
  project(frame: number, value: number): TuningPoint | null;
}) {
  const { min, max, step } = knob.editor;
  const initial = values[knob.id], aspect = spec.aspect ?? 1;
  if (min === undefined || max === undefined || !knob.editor.validate(initial) || !(aspect > 0 && Number.isFinite(aspect))) {
    throw new Error(`A pose handle needs a valid bounded value and shot aspect for ${knob.id}`);
  }
  const current = initial, low = min;
  const high = step ? low + Math.floor((max - low) / step + 1e-8) * step : max;
  const divisions = step ? Math.max(1, Math.min(48, Math.round((high - low) / step))) : 48;
  let lastFrame: number | undefined, stops: Stop[] = [];
  function path(frame: number) {
    if (frame === lastFrame) return stops;
    lastFrame = frame;
    stops = [];
    const samples = Array.from({ length: divisions + 1 }, (_, i) => low + (high - low) * i / divisions);
    samples.push(current);
    for (const value of [...new Set(samples)].toSorted((a, b) => a - b)) {
      const at = spec.project(frame, value);
      if (!at) { stops = []; break; }
      if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) throw new Error(`Invalid projection for ${knob.id} at frame ${frame}`);
      stops.push({ value, at });
    }
    return stops;
  }
  return defineTuningGizmo(knob, values, {
    target: spec.target, label: spec.label ?? knob.label, axis: 'both',
    project(frame) {
      const guide = path(frame), at = guide.find(stop => stop.value === current)?.at;
      if (!at || at.x < 0 || at.x > 1 || at.y < 0 || at.y > 1) return null;
      return { at, guide: guide.map(stop => stop.at), audition: spec.audition };
    },
    move(frame, _from, to) {
      const value = nearestOnPath(path(frame), to, current, aspect);
      if (step === undefined) return value;
      return Number((low + Math.round((value - low) / step) * step).toPrecision(13));
    },
  });
}

/** Find a visible joint in the requested appearances. Prefer its authored audition pose when that pose is visible. */
export function poseHandleFrame(resolved: ResolvedTuning<unknown>, lane: TuningResolvedLane) {
  const visible = (g: TuningCanvasGrip) => g.knob === lane.id && g.at.x >= 0 && g.at.x <= 1 && g.at.y >= 0 && g.at.y <= 1;
  const spans = lane.intervals.length ? lane.intervals : [{ from: 0, end: resolved.frames }];
  for (const { from, end } of spans) {
    for (let frame = Math.max(0, from); frame < Math.min(resolved.frames, end); frame++) {
      const grip = resolved.grips(frame).find(visible);
      if (!grip) continue;
      const park = grip.audition?.park;
      if (park !== undefined && park >= from && park < end && park < resolved.frames && resolved.grips(park).some(visible)) return park;
      return frame;
    }
  }
  return null;
}
