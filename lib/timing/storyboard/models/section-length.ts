import type { TuningSpan } from '#lib/platform/tuning/models/tuning.ts';
import type { Timeline } from '#lib/timing/timeline/models/timeline.ts';
import { timingBounds, timingGridValue, timingKnob, tuningMomentFrame, withTimingEdge } from './timing-edge.ts';

type SectionLength<T> = {
  label: string; description?: string; initial: number; min?: never; max?: never; step?: number;
  span: TuningSpan; target?: string; changesSceneEnd?: boolean;
  fill: (seconds: number) => T;
};

/** Bind a passage's seconds to its span. Build the candidate with fill(read(length)).
 * A fixed-cut passage fits before its scene cut. An elastic passage consumes the remaining runtime budget,
 * or extends freely if the storyboard has no deadline. */
export function sectionLength<T>(id: string, options: SectionLength<T>) {
  const { span, target, step, changesSceneEnd = true } = options;
  const knob = timingKnob(id, { ...options, unit: 's', placements: [{ target, spans: [span] }] });
  function bounds(timeline: Timeline, _current: number, maxSeconds?: number) {
    const { fps } = timeline, from = tuningMomentFrame(timeline, span.from);
    const slack = maxSeconds === undefined ? timeline.end : Math.floor(maxSeconds * fps) - timeline.end;
    const end = changesSceneEnd ? tuningMomentFrame(timeline, span.to) + slack : timeline.scene(span.to.scene).to;
    const stops = timingBounds(1 / fps, (end - from) / fps, step);
    return { ...stops, extend: changesSceneEnd && maxSeconds === undefined };
  }
  const timing = withTimingEdge(knob, {
    edge: { span, grip: 'to', changesSceneEnd }, sectionSeconds: true, bounds,
    valueAtFrame(timeline, frame, current, maxSeconds) {
      const delta = Math.round(frame) - tuningMomentFrame(timeline, span.to);
      const stops = bounds(timeline, current, maxSeconds);
      return timingGridValue({ ...stops, max: stops.extend ? Infinity : stops.max, step }, current + delta / timeline.fps, current, delta);
    },
  });
  return { ...timing, fill: options.fill };
}
