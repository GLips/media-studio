import type { Tuning, TuningSubject, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { StillsDef } from '#lib/picture/stills/studio/stills.tsx';
import { STILL_PRESETS } from '#lib/picture/stills/models/still-presets.ts';

export type NativeStillSubject = Extract<TuningSubject, { kind: 'still' }>;
export type StillTuningSource = {
  default: StillsDef | null;
  tuning?: Tuning<StillsDef> & { bindings: readonly { subject: NativeStillSubject; path: string }[] };
};

export function stillSize(stills: StillsDef, { design, preset, variant }: NativeStillSubject) {
  const selected = stills.designs[design];
  const format = selected?.presets.find(key => key === preset);
  if (!format || !Object.hasOwn(selected.variants, variant)) throw new Error(`Unknown still ${design}/${preset}/${variant}`);
  return { preset: format, ...STILL_PRESETS[format] };
}

/** Resolve only the declared design/preset/variant combination for a tuned native still. */
export function resolveCompositionStill(source: StillTuningSource, subject: NativeStillSubject, values?: TuningValues): StillsDef {
  if (!source.default) throw new Error('Project has no stills');
  if (values === undefined) return source.default;
  const bound = source.tuning?.bindings.some(({ subject: other }) => other.design === subject.design && other.preset === subject.preset && other.variant === subject.variant);
  if (!bound || !source.tuning) throw new Error('No project tuning binding for this still');
  return source.tuning.resolve(subject, values).piece;
}
