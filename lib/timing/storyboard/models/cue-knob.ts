import type { Timeline } from '#lib/timing/timeline/models/timeline.ts';
import { timingBounds, timingGridValue, timingKnob, withTimingEdge } from './timing-edge.ts';
import type { Storyboard } from './storyboard.ts';

// Numeric cue literals become editable numbers, while scene and cue names stay literal for defineVideo.
type TunedBoard<T> = { [K in keyof T]: T[K] extends number ? number : TunedBoard<T[K]> };

type NumericCues<S extends Storyboard> = {
  [K in keyof S['scenes'] & string]: {
    [C in keyof S['scenes'][K]['cues'] & string]: S['scenes'][K]['cues'][C] extends number ? `${K}.${C}` : never
  }[keyof S['scenes'][K]['cues'] & string]
}[keyof S['scenes'] & string];

type CueOptions = { label: string; description?: string; min?: never; max?: never; step?: number; target?: string; reserveFrames?: number };

/** Bind a numeric cue in its own scene, in seconds or fitted beats. reserveFrames is the exposure the
 * action needs between its onset and the next cut (default one frame). An optional grid starts at zero. */
export function cueKnob<S extends Storyboard>(board: S, id: NumericCues<S>, options: CueOptions) {
  const separator = id.indexOf('.');
  const scene = id.slice(0, separator), cue = id.slice(separator + 1);
  const row = board.scenes[scene], initial = row?.cues?.[cue];
  if (typeof initial !== 'number') throw new Error(`Expected numeric storyboard cue ${id}`);
  const span = { from: { scene, edge: 'start' }, to: { scene, cue } } as const;
  const { step, reserveFrames = 1 } = options;
  if (!Number.isSafeInteger(reserveFrames) || reserveFrames < 0) throw new Error(`Invalid exposure for ${id}`);
  const base = timingKnob(id, { ...options, initial, unit: row.beats === undefined ? 's' : 'beats', placements: [{ target: options.target, spans: [span] }] });
  function valueAt(timeline: Timeline, frame: number) {
    const placed = timeline.scene(scene);
    if (frame === placed.origin) return 0;
    if (row.beats === undefined) return (frame - placed.origin) / timeline.fps;
    if (frame === placed.end) return placed.beats;
    const preceding = timeline.scenes.slice(0, placed.n - 1).reduce((beats, previous) => beats + previous.beats, 0);
    return timeline.beatAtFrame(frame) - preceding;
  }
  function bounds(timeline: Timeline) {
    const placed = timeline.scene(scene);
    return timingBounds(Math.max(0, valueAt(timeline, placed.from)), valueAt(timeline, placed.to - reserveFrames), step);
  }
  const timing = withTimingEdge(base, {
    edge: { span, grip: 'to', changesSceneEnd: false }, bounds,
    valueAtFrame(timeline, desired, current) {
      const frame = Math.round(desired), edge = timeline.cue(id);
      if (frame === edge) return current;
      const value = valueAt(timeline, frame);
      return timingGridValue({ ...bounds(timeline), step }, value, current, frame - edge);
    },
  });
  return {
    ...timing,
    storyboard(value: number): TunedBoard<S> {
      if (!base.editor.validate(value)) throw new Error(`Invalid value for ${id}`);
      // SAFETY: the overlay preserves all keys and replaces one numeric literal with an authored number.
      return { ...board, scenes: { ...board.scenes, [scene]: { ...row, cues: { ...row.cues, [cue]: value } } } } as TunedBoard<S>;
    },
  };
}
