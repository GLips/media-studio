import type { TuningKnob, TuningTake, TuningValues } from './tuning.ts';
import { sameTuningValue } from './tuning-values.ts';

/** Offer a directed pair on one control. Both takes inherit every other value from the viewed draft. */
export function withTuningComparison<K extends TuningKnob>(knob: K, alternatives: NonNullable<TuningKnob<NoInfer<K['initial']>>['comparison']>) {
  if (alternatives.some(option => !option.label.trim() || !knob.editor.validate(option.value)) || sameTuningValue(alternatives[0].value, alternatives[1].value)) {
    throw new Error(`Compare two distinct, valid settings for ${knob.id}`);
  }
  return { ...knob, comparison: alternatives };
}

export function tuningComparisonTakes(knob: TuningKnob, values: TuningValues, keys: ReadonlySet<string>): [TuningTake, TuningTake] {
  const comparison = knob.comparison;
  if (!comparison) throw new Error(`No comparison for ${knob.id}`);
  const take = (index: 0 | 1) => {
    const option = comparison[index];
    let key = 'compare-' + knob.id + '-' + index;
    while (keys.has(key)) key += '-';
    return { key, label: option.label, values: { ...values, [knob.id]: option.value } };
  };
  return [take(0), take(1)];
}
