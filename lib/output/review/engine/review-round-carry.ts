import { canonicalTuningValues, initialTuningValues, sameTuningValue } from '#lib/platform/tuning/models/tuning-values.ts';
import type { Tuning, TuningCarryIssue, TuningRoundKey, TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { ReviewDecision, ReviewFile } from '../models/review-threads.ts';
import { inferControlChanges, previousControls, roundControls, type RoundArrival } from '../models/review-tuning-arrival.ts';
import { reviewTuningTopic, type ReviewTuningRecord } from '../models/review-tuning.ts';

function carriedValues(tuning: Tuning<unknown>, round: TuningRoundKey, record: ReviewTuningRecord, defaults: TuningValues, take: TuningTake, issues: TuningCarryIssue[]) {
  const next = { ...defaults };
  const knobs = new Map(tuning.knobs.map(k => [k.id, k]));
  const previous = new Map(previousControls(record).map(k => [k.id, k]));
  function omit(id: string, reason: string) {
    issues.push({ takeKey: take.key, take: take.label, id, control: previous.get(id)?.label ?? id, value: take.values[id], reason });
  }
  for (const [id, value] of Object.entries(take.values)) {
    const knob = knobs.get(id), old = previous.get(id);
    if (!knob) omit(id, 'control removed');
    else {
      const unitChanged = old && (old.domain || old.unit !== undefined) && old.unit !== knob.unit;
      if (!unitChanged && knob.editor.validate(value)) next[id] = value;
      else {
        const migrated = knob.editor.carry?.(value, old?.unit, take.values);
        if (migrated !== undefined && knob.editor.validate(migrated)) next[id] = migrated;
        else omit(id, unitChanged ? 'unit changed' : 'outside the new settings');
      }
    }
  }
  // Some projects constrain pairs of otherwise valid controls. Try the complete take first so coupled
  // settings survive together. On failure retain each compatible edit and identify the rejected values.
  try {
    tuning.resolve(round.subject, next);
    return canonicalTuningValues(tuning.knobs, next);
  } catch {
    const compatible = { ...defaults };
    tuning.resolve(round.subject, compatible);
    for (const [id, value] of Object.entries(next)) {
      if (sameTuningValue(value, defaults[id])) continue;
      try {
        tuning.resolve(round.subject, { ...compatible, [id]: value });
        compatible[id] = value;
      } catch {
        omit(id, 'cannot play with the other settings');
      }
    }
    return canonicalTuningValues(tuning.knobs, compatible);
  }
}

export function latestTuningDecision(file: ReviewFile, round: TuningRoundKey) {
  const topic = reviewTuningTopic(round);
  return file.decisions.findLast(d => d.topic === topic && d.tuning);
}

/** Seed both the read-only preview and the first write from the same landed values under the new binding. */
export function startTuningRound(prior: ReviewDecision | undefined, round: TuningRoundKey, tuning: Tuning<unknown>) {
  const defaults = initialTuningValues(tuning.knobs);
  const original = { key: 'original', label: 'Original', values: defaults };
  const controls = roundControls(tuning.knobs);
  const issues: TuningCarryIssue[] = [];
  const record = prior?.tuning;
  const draft = !!(record?.operations.some(op => op.landed) || prior?.decided?.tuning || record?.arrival?.carriedDraft || record?.differences.length);
  const values = record && draft ? carriedValues(tuning, round, record, defaults, { key: 'current', label: 'Current', values: record.current.values }, issues) : defaults;
  const keys = new Set(['original', 'current', ...tuning.presets.map(t => t.key)]);
  const kept = record?.kept.map(take => {
    let key = take.key;
    while (keys.has(key)) key += '-kept';
    keys.add(key);
    return { ...take, key, values: carriedValues(tuning, round, record, defaults, take, issues) };
  }) ?? [];
  const arrival: RoundArrival | undefined = prior && record && { from: prior.id, revision: record.current.revision, changes: inferControlChanges(record, controls), carriedDraft: draft, issues };
  return { current: { round, revision: 0, values }, original, controls, kept, arrival };
}
