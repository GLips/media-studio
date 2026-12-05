import { sameTuningValue } from '#lib/platform/tuning/models/tuning-values.ts';
import type { TuningKnob, TuningResolvedLane, TuningValues } from '#lib/platform/tuning/models/tuning.ts';

export function restoreTuningControls(current: TuningValues, saved: TuningValues, knobs: readonly TuningKnob[]): TuningValues {
  return { ...current, ...Object.fromEntries(knobs.map(k => [k.id, saved[k.id]])) };
}

export function tuningControlsDiffer(a: TuningValues, b: TuningValues, knobs: readonly TuningKnob[]) {
  return knobs.some(k => !sameTuningValue(a[k.id], b[k.id]));
}

/** Join touching spans while keeping separate passes through a recurring subject individually reachable. */
export function tuningGroupSpans(lanes: readonly TuningResolvedLane[]) {
  const spans: { from: number; end: number }[] = [];
  for (const run of lanes.flatMap(lane => lane.intervals).toSorted((a, b) => a.from - b.from)) {
    const last = spans.at(-1);
    if (last && run.from <= last.end) last.end = Math.max(last.end, run.end);
    else spans.push({ ...run });
  }
  return spans;
}
