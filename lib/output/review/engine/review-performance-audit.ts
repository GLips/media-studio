import type { ResolvedTuning, TuningKnob, TuningValues } from '#lib/platform/tuning/models/tuning.ts';

/** Exercise the same forward and inverse pair as a marker drag. Two nearby settings can land on
 * the same exposure, so compare the resulting frame, not equality of the underlying control. */
export function auditPerformanceBeats<Piece>(source: ResolvedTuning<Piece>, knobs: readonly TuningKnob[], values: TuningValues,
  resolve: (candidate: TuningValues) => ResolvedTuning<Piece>) {
  for (const lane of source.performances ?? []) {
    for (const {id, label, drag} of lane.beats) {
      if (!drag) continue;
      const knob = knobs.find(k => k.id === drag.knob);
      if (!knob) throw new Error(`Beat ${label} directs undeclared control ${drag.knob}`);
      const {min, max, step} = knob.editor;
      if (min === undefined || max === undefined) throw new Error(`No limits for beat ${label}`);
      const high = step ? Number((min + Math.floor((max - min) / step + 1e-8) * step).toPrecision(15)) : max;
      const frameAt = (value: number) => {
        const candidate = resolve({...values, [knob.id]: value});
        const marker = candidate.performances?.find(p => p.id === lane.id)?.beats.find(b => b.id === id);
        if (marker?.drag?.knob !== knob.id) throw new Error(`Beat ${label} lost its binding at ${knob.label} = ${value}`);
        return marker.frame;
      };
      for (const endpoint of [min, high]) {
        const desired = frameAt(endpoint), actual = frameAt(drag.valueAtFrame(desired));
        if (Math.abs(actual - desired) > 1) throw new Error(`Dragging ${label} to frame ${desired} gives frame ${actual}; check its timing inverse`);
      }
    }
  }
}
