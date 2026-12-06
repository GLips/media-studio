import { useMemo, useState } from 'react';
import type { ResolvedTuning, Tuning, TuningSubject, TuningValues } from '#lib/platform/tuning/models/tuning.ts';

function cachedResolution<P>(tuning: Tuning<P>, subject: TuningSubject) {
  const cache = new WeakMap<TuningValues, ResolvedTuning<P>>();
  return (values: TuningValues) => {
    const existing = cache.get(values);
    if (existing) return existing;
    const candidate = tuning.resolve(subject, values);
    cache.set(values, candidate);
    return candidate;
  };
}

/** Resolve each immutable take once. A gesture may propose conflicting edits while crossing another strip. */
export function useTuningResolution<P>(tuning: Tuning<P>, subject: TuningSubject) {
  const [candidateError, setCandidateError] = useState<string>();
  const resolve = useMemo(() => cachedResolution(tuning, subject), [tuning, subject]);
  function validateEdit(values: TuningValues) {
    try {
      const candidate = resolve(values);
      setCandidateError(undefined);
      return candidate;
    } catch (error) {
      setCandidateError(error instanceof Error ? error.message : String(error));
      return null;
    }
  }
  return { resolve, validateEdit, candidateError, clearCandidateError: () => setCandidateError(undefined) };
}
