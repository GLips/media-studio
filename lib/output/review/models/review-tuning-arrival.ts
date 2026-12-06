import type { ReviewFile } from './review-threads.ts';
import { reviewTuningTopic } from './review-tuning.ts';
import type { TuningCarryIssue, TuningKnob, TuningRoundKey, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { ReviewTuningRecord } from './review-tuning.ts';

export type RoundControl = Pick<TuningKnob, 'id' | 'label' | 'unit'> & {
  domain?: Pick<TuningKnob['editor'], 'min' | 'max' | 'step' | 'choices'> & { view: TuningKnob['editor']['view'] | 'beat' | 'pose' | 'feel' | 'curve' };
};
export type RoundPlate = { frame: number; image: string };
export type BakeProof = { cue: string; previous: RoundPlate; source: RoundPlate };
export type ControlChange = { id: string; label: string; value?: TuningValues[string]; unit?: string; deltaFrames?: number } & (
  | { kind: 'baked'; proof: BakeProof }
  | { kind: 'added' | 'changed' | 'retained' | 'removed' | 'retired' | 'unverified' }
);
export type RoundArrival = { carriedDraft?: boolean; issues?: readonly TuningCarryIssue[]; from: string; revision: number; changes: readonly ControlChange[] };

/** The director's receipt follows the edits on the arriving draft. The full inventory is kept for migration and bake proofs. */
export function landingChanges(file: ReviewFile, arrival?: RoundArrival): readonly ControlChange[] {
  if (!arrival) return [];
  const prior = file.decisions.find(d => d.id === arrival.from)?.tuning;
  const set = new Set(prior?.differences.map(d => d.id));
  return arrival.changes.filter(c => set.has(c.id) && c.kind !== 'retained' && c.kind !== 'unverified');
}

/** Keep the value domain across source edits, including edits that only rename a control. */
export function roundControls(knobs: readonly TuningKnob[]): RoundControl[] {
  return knobs.map(({ id, label, unit, editor }) => {
    const { view, min, max, step, choices } = editor;
    return { id, label, unit, domain: { view, min, max, step, choices } };
  });
}

export function previousControls(record: ReviewTuningRecord): RoundControl[] {
  return record.controls ?? Object.keys(record.original.values).map(id => {
    const edit = record.differences.find(d => d.id === id);
    return { id, label: edit?.label ?? id, unit: edit?.unit };
  });
}

export function inferControlChanges(record: ReviewTuningRecord, controls: readonly RoundControl[]): ControlChange[] {
  const previous = previousControls(record);
  return [...controls.map((control): ControlChange => {
    const old = previous.find(c => c.id === control.id);
    if (!old) return { id: control.id, label: control.label, kind: 'added' };
    if (!old.domain) return { id: control.id, label: control.label, kind: 'unverified' };
    const changed = old.unit !== control.unit || JSON.stringify(old.domain) !== JSON.stringify(control.domain);
    return { id: control.id, label: control.label, kind: changed ? 'changed' : 'retained' };
  }), ...previous.filter(old => !controls.some(c => c.id === old.id)).map(({ id, label }) => ({ id, label, kind: 'removed' as const }))];
}

export function controlChangeText(change: ControlChange) {
  if (change.kind === 'baked') {
    const delta = change.deltaFrames;
    const setting = typeof change.value === 'object' ? '' : ` ${String(change.value)}${change.unit ?? ''}`;
    const value = delta === undefined ? setting : ` ${delta > 0 ? '+' : ''}${delta}f`;
    return `${change.label}${value} baked`;
  }
  const label = { unverified: 'previous range unrecorded', added: 'new', retained: 'still adjustable', changed: 'settings changed', retired: 'retired', removed: 'Removed this round' };
  return `${change.label} · ${label[change.kind]}`;
}

/** An implicit arrival stays virtual until release. Looking at history never elects a decision. */
export function subjectRoundHistory(file: ReviewFile, round: TuningRoundKey, controls: readonly RoundControl[], issues?: readonly TuningCarryIssue[]) {
  const topic = reviewTuningTopic(round);
  const history = file.decisions.filter(d => d.topic === topic).flatMap(d => d.tuning ? [{
    id: d.id, epoch: d.tuning.current.round.epoch, signed: !!d.decided?.tuning, arrival: d.tuning.arrival,
  }] : []);
  const latest = history.at(-1);
  if (latest && latest.epoch !== round.epoch) {
    const prior = file.decisions.find(d => d.id === latest.id)?.tuning;
    if (prior) history.push({ id: '', epoch: round.epoch, signed: false,
      arrival: { issues, from: latest.id, revision: prior.current.revision, changes: inferControlChanges(prior, controls) } });
  }
  return history;
}

export function carryIssueText(issue: TuningCarryIssue) {
  return `${issue.take} · ${issue.control} (${JSON.stringify(issue.value)}) could not carry over · ${issue.reason}`;
}
