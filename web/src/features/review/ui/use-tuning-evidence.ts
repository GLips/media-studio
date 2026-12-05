import { sameTuningValue } from '#lib/platform/tuning/models/tuning-values.ts';
import { useMemo, useState } from 'react';
import type { TuningFrameJob, TuningKnob, TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { Evidence } from './tuning-viewer-props.ts';

/** Choose the checked picture or live preview that represents each take at the inspection time. */
export function useTuningEvidence(
  knobs: readonly TuningKnob[], knob: TuningKnob | undefined, evidenceFrame: number, lastChecked?: Evidence,
) {
  const [checked, setChecked] = useState<Extract<TuningFrameJob, { state: 'ready' }> | null>(null);
  const reference = useMemo(
    () => (checked ? { key: `checked-${checked.id}`, label: 'Checked frame', values: checked.request.values } : undefined),
    [checked],
  );
  const lastProof = checked ? { ...checked.request, imageHash: checked.imageHash, imageUrl: checked.imageUrl } : lastChecked;
  const paint = !!lastProof && (knob?.live === 'checked-only' || knobs.every((k) => k.live === 'checked-only'));
  const proofKnobs = knobs.filter(k => k.live === 'checked-only');
  function proofValues(values: TuningValues) {
    const described = proofKnobs.length ? proofKnobs : knobs.filter(k => !sameTuningValue(values[k.id], k.initial));
    if (!described.length) return 'Source settings';
    return described.map(k => {
      const value = values[k.id];
      if (typeof value === 'number') return `${k.label} ${Number(value.toFixed(3))}${k.unit ? ' ' + k.unit : ''}`;
      if (typeof value === 'string') return `${k.label} · ${value}`;
      if (typeof value === 'boolean') return `${k.label} ${value ? 'on' : 'off'}`;
      return `${k.label} adjusted`;
    }).join(' · ');
  }
  function pictureEvidence(take: TuningTake): Evidence | undefined {
    if (checked && take.key === reference?.key) return lastProof;
    if (!paint) return undefined;
    const matches = (proof?: Evidence) => proof?.frame === evidenceFrame && sameTuningValue(proof.values, take.values);
    if (matches(lastProof)) return lastProof;
    if (matches(lastChecked)) return lastChecked;
    return lastProof;
  }
  function liveQuality(values: TuningValues) {
    return knobs.some((k) => k.live === 'proxy' && !sameTuningValue(values[k.id], k.initial)) ? 'proxy' : 'draft';
  }
  return { setChecked, reference, lastProof, paint, proofValues, pictureEvidence, liveQuality };
}
