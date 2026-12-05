import type { PerformanceLane } from '#lib/platform/tuning/models/tuning-performance.ts';
import type { ResolvedTuning, TuningKnob, TuningValues } from '#lib/platform/tuning/models/tuning.ts';

import type { TuningPane } from './tuning-compare-pane.tsx';

type Clock = Pick<ResolvedTuning<unknown>, 'magnets' | 'frames' | 'fps'>;

/** Candidate time in seconds at frame zero of the shared comparison clock. */
export function tuningComparedOffset(master: Clock, follower: Clock, join: number) {
  if (master === follower) return 0;
  const anchor = master.magnets.filter(tick => tick.kind === 'cue' && tick.frame < join)
    .toSorted((a, b) => b.frame - a.frame)
    .map(tick => ({ master: tick.frame, other: follower.magnets.find(other => other.kind === 'cue' && other.label === tick.label)?.frame }))
    .find(cue => cue.other !== undefined);
  return (anchor?.other ?? 0) / follower.fps - (anchor?.master ?? 0) / master.fps;
}

/** Align at a common cue, then park the shorter take at its end. */
export function tuningComparedFrame(frame: number, master: Clock, follower: Clock, join: number): number {
  const seconds = frame / master.fps + tuningComparedOffset(master, follower, join);
  return Math.max(0, Math.min(follower.frames - 1, Math.round(seconds * follower.fps)));
}

/** A following cut may serve as a fixed drag limit. Audition the last acting beat inside the authored placements. */
export function performanceAudition<P>(candidate: ResolvedTuning<P>, lane: PerformanceLane) {
  const controls = new Set(lane.beats.map(beat => beat.drag?.knob));
  const spans = candidate.lanes.filter(control => controls.has(control.id)).flatMap(control => control.intervals);
  const last = lane.beats.at(-1)!;
  const end = spans.some(span => span.end === last.frame) && !spans.some(span => span.from <= last.frame && last.frame < span.end)
    ? lane.beats.at(-2)?.frame ?? last.frame : last.frame;
  return {from: lane.beats[0].frame, end};
}

export function controlComparisonAudition<P>(control: TuningKnob, values: TuningValues, master: ResolvedTuning<P>,
  resolve: (values: TuningValues) => ResolvedTuning<P>, join: number) {
  const spans = master.lanes.find(lane => lane.id === control.id)?.intervals ?? [];
  const performance = master.performances?.find(lane => spans.some(span =>
    lane.beats[0].frame < span.end && lane.beats[lane.beats.length - 1].frame >= span.from));
  if (!performance) return undefined;
  const range = performanceAudition(master, performance);
  for (const option of control.comparison ?? []) {
    const candidate = resolve({ ...values, [control.id]: option.value });
    const variant = candidate.performances?.find(lane => lane.id === performance.id);
    if (!variant) continue;
    const bounds = performanceAudition(candidate, variant), offset = tuningComparedOffset(master, candidate, join);
    range.from = Math.min(range.from, Math.round((bounds.from / candidate.fps - offset) * master.fps));
    range.end = Math.max(range.end, Math.round((bounds.end / candidate.fps - offset) * master.fps));
  }
  return range;
}

export function stageTake<P>(slot: TuningPane, resolve: (values: TuningValues) => ResolvedTuning<P>, master: ResolvedTuning<P>, join: number) {
  const candidate = resolve(slot.take.values);
  return { side: slot.side, audible: slot.audible, resolved: candidate, offset: tuningComparedOffset(master, candidate, join) };
}
