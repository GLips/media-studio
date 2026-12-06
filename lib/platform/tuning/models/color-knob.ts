import { defineTuningKnob } from './tuning-knobs.ts';
import type { TuningKnob, TuningSwatch } from './tuning.ts';

const rgb = /^#[\da-f]{6}$/i;

/** Resolve an authored palette key or a free RGB selection to a six-digit CSS colour. */
export function tuningColor(value: string, swatches: readonly TuningSwatch[]) {
  return swatches.find(s => (s.value ?? s.color) === value)?.color ?? value;
}

/** Pick a colour live on the picture. Swatches may keep stable domain keys beside free RGB values. */
export function colorKnob(id: string, options: Pick<TuningKnob<string>, 'initial' | 'label'> &
  Partial<Pick<TuningKnob<string>, 'description' | 'placements' | 'live'>> & { swatches?: readonly TuningSwatch[] }) {
  const swatches = options.swatches ?? [];
  const keys = swatches.map(s => s.value ?? s.color);
  if (new Set(keys).size !== keys.length || swatches.some(s => !s.label.trim() || !rgb.test(s.color) ||
    (s.value !== undefined && (!s.value.trim() || (rgb.test(s.value) && s.value.toLowerCase() !== s.color.toLowerCase()))))) {
    throw new Error(`Invalid colour palette for ${id}`);
  }
  return defineTuningKnob(id, options, {
    view: 'color', swatches, extremes: ['#000000', '#ffffff', ...keys],
    validate: (value): value is string => typeof value === 'string' && (rgb.test(value) || keys.includes(value)),
  });
}
