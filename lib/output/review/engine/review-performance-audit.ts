import type { ResolvedTuning, TuningKnob, TuningValues } from '#lib/platform/tuning/models/tuning.ts';

/** Direct each beat to the first and last frame its causal neighbours permit.
 * Check the forward pose on the resulting take, including the author's inverse and numeric grid. */
export function auditPerformanceBeats<Piece>(source: ResolvedTuning<Piece>, knobs: readonly TuningKnob[], values: TuningValues,
  resolve: (candidate: TuningValues) => ResolvedTuning<Piece>) {
  const endpoints = new Map<string, number[]>();
  for (const lane of source.performances ?? []) {
    for (const {id, label, drag} of lane.beats) {
      if (!drag) continue;
      const knob = knobs.find(k => k.id === drag.knob);
      if (!knob || !drag.limits) throw new Error(`Beat ${label} has no knob or causal interval`);
      const valuesAtEnds = endpoints.get(knob.id) ?? [];
      for (const frame of [drag.limits.min.frame, drag.limits.max?.frame ?? source.frames - 1]) {
        const value = drag.valueAtFrame(frame);
        const candidate = resolve({...values, [knob.id]: value});
        const marker = candidate.performances?.find(p => p.id === lane.id)?.beats.find(b => b.id === id);
        if (marker?.drag?.knob !== knob.id) throw new Error(`Beat ${label} lost its binding at ${knob.label} = ${value}`);
        if (Math.abs(marker.frame - frame) > 1) throw new Error(`Dragging ${label} to frame ${frame} gives frame ${marker.frame}; check its timing inverse`);
        valuesAtEnds.push(value);
      }
      endpoints.set(knob.id, valuesAtEnds);
    }
  }
  return endpoints;
}
