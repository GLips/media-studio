import { numberKnob } from '#lib/platform/tuning/models/tuning-knobs.ts';
import type { TuningSpan } from '#lib/platform/tuning/models/tuning.ts';
import { timingGridValue, tuningMomentFrame, withTimingEdge } from './timing-edge.ts';

type SectionLength<T> = {
  label: string; initial: number; min: number; max: number; step?: number;
  span: TuningSpan; target?: string; changesSceneEnd?: boolean;
  fill: (seconds: number) => T;
};

/** Bind the duration of a passage, in seconds, to its storyboard span. In build, call fill(read(length)) to
 * construct the candidate storyboard, including how pictures, hits and sound consume the time. The resolver checks
 * the actual cut on that board to within a frame. A fixed-cut passage sets changesSceneEnd to false. */
export function sectionLength<T>(id: string, options: SectionLength<T>) {
  if (options.min < 0) throw new Error(`Section ${id} needs a nonnegative duration`);
  const { span, target } = options;
  const knob = numberKnob(id, { ...options, unit: 's', placements: [{ target, spans: [span] }] });
  const timing = withTimingEdge(knob, {
    edge: { span, grip: 'to', changesSceneEnd: options.changesSceneEnd ?? true },
    sectionSeconds: true,
    valueAtFrame(timeline, frame, current) {
      const delta = Math.round(frame) - tuningMomentFrame(timeline, span.to);
      return timingGridValue(options, current + delta / timeline.fps, current, delta);
    },
  });
  return { ...timing, fill: options.fill };
}
