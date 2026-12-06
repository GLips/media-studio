import type { BoundProperty } from '#lib/platform/tuning/models/move-property.ts';
import type { TuningKnob, TuningResolvedLane } from '#lib/platform/tuning/models/tuning.ts';

/** Inspect the actual grid endpoints, including a range resolved from the current storyboard. */
export function tuningRange(knob: TuningKnob, lane?: TuningResolvedLane) {
  const { step } = knob.editor;
  const { min, max } = lane?.grip?.bounds ?? knob.editor;
  if (typeof knob.initial !== 'number' || min === undefined || max === undefined) return undefined;
  const high = step ? Number((min + Math.floor((max - min) / step + 1e-8) * step).toPrecision(15)) : max;
  return { min, max: high, step };
}

/** Hand-picked scalar domains need room to direct, or a written reason printed by the audit. */
export function checkTuningRange(knob: TuningKnob, fps?: number, track?: BoundProperty) {
  const initial = track ? track.base(track.from) : knob.initial;
  const range = track && track.min !== undefined && track.max !== undefined ? {min:track.min,max:track.max,step:track.step} : tuningRange(knob);
  if (!range || track?.part || typeof initial !== 'number' || knob.editor.view === 'timing') return undefined;
  if (knob.editor.narrowReason?.trim()) return `Range exception · ${knob.editor.narrowReason}`;
  const width = range.max - range.min;
  const exposureTravel = knob.unit === 's' && fps ? width * fps : undefined;
  const frames = knob.unit === 'fr' ? width : exposureTravel;
  const brief = frames !== undefined && frames <= Math.max(2, Math.floor((fps ?? 0) / 4));
  if (brief || (range.step && width < 4 * range.step) || width <= Math.abs(initial) / 2 || (knob.unit === '°' && width < 30)) {
    throw new Error(`Narrow range for ${knob.label} (${knob.id}): ${range.min}–${range.max}${knob.unit ?? ''}. Widen it or explain the constraint with narrowReason.`);
  }
  return undefined;
}
