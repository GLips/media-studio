import { numberKnob } from '#lib/platform/tuning/models/tuning-knobs.ts';
import type { TuningTimingKnob, TuningMoment } from '#lib/platform/tuning/models/tuning.ts';
import type { Timeline } from '#lib/timing/timeline/models/timeline.ts';
import type { Storyboard } from './storyboard.ts';

// Numeric cue literals become editable numbers, while scene and cue names stay literal for defineVideo.
type TunedBoard<T> = { [K in keyof T]: T[K] extends number ? number : TunedBoard<T[K]> };

type NumericCues<S extends Storyboard> = {
  [K in keyof S['scenes'] & string]: {
    [C in keyof S['scenes'][K]['cues'] & string]: S['scenes'][K]['cues'][C] extends number ? `${K}.${C}` : never
  }[keyof S['scenes'][K]['cues'] & string]
}[keyof S['scenes'] & string];

/** Resolve a tuning placement on the candidate's video clock. Scene edges are cuts. */
export function tuningMomentFrame(timeline: Timeline, moment: TuningMoment): number {
  const scene = timeline.scene(moment.scene);
  const frame = 'cue' in moment ? timeline.cue(`${moment.scene}.${moment.cue}`) : scene[moment.edge === 'start' ? 'from' : 'to'];
  return frame + (moment.offsetFrames ?? 0);
}

type CueOptions = { label: string; min: number; max: number; step?: number; target?: string };

/** Bind an authored numeric cue, in its original units. A step is a hard author grid starting at min. */
export function cueKnob<S extends Storyboard>(board: S, id: NumericCues<S>, options: CueOptions) {
  const separator = id.indexOf('.');
  const scene = id.slice(0, separator), cue = id.slice(separator + 1);
  const row = board.scenes[scene], initial = row?.cues?.[cue];
  if (typeof initial !== 'number') throw new Error(`Expected numeric storyboard cue ${id}`);
  const span = { from: { scene, edge: 'start' }, to: { scene, cue } } as const;
  const { min, max, step } = options;
  const base = numberKnob(id, { ...options, initial, unit: row.beats === undefined ? 's' : 'beats', placements: [{ target: options.target, spans: [span] }] });
  const knob: TuningTimingKnob = { ...base, editor: { ...base.editor, view: 'timing' }, edge: { span, grip: 'to', changesSceneEnd: false } };
  return {
    ...knob,
    storyboard(value: number): TunedBoard<S> {
      if (!knob.editor.validate(value)) throw new Error(`Invalid value for ${id}`);
      // SAFETY: the overlay preserves all keys and replaces one numeric literal with an authored number.
      return { ...board, scenes: { ...board.scenes, [scene]: { ...row, cues: { ...row.cues, [cue]: value } } } } as TunedBoard<S>;
    },
    valueAtFrame(timeline: Timeline, desired: number, current: number) {
      const frame = Math.round(desired), edge = timeline.cue(id);
      if (frame === edge) return current;
      const placed = timeline.scene(scene);
      const precedingBeats = timeline.scenes.slice(0, placed.n - 1).reduce((beats, previous) => beats + previous.beats, 0);
      const value = row.beats === undefined ? current + (frame - edge) / timeline.fps : timeline.beatAtFrame(frame) - precedingBeats;
      if (step === undefined) return Math.max(min, Math.min(max, value));
      let tick = Math.round((value - min) / step);
      // A one-frame nudge on a coarse grid advances one legal stop even if the nearest is still the current one.
      if (Math.abs(frame - edge) === 1 && tick === Math.round((current - min) / step)) tick += Math.sign(frame - edge);
      return min + step * Math.max(0, Math.min(Math.floor((max - min) / step + 1e-8), tick));
    },
  };
}
