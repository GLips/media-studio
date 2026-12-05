import { carryIssueText, controlChangeText } from './review-tuning-arrival.ts';
import type { TuningSubject, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { ReviewFile } from './review-threads.ts';
import type { ReviewTuningDifference } from './review-tuning.ts';

export function reviewTuningSubjectName(subject: TuningSubject): string {
  switch (subject.kind) {
    case 'video': return subject.composition;
    case 'frame': return [subject.composition, subject.at.scene, 'cue' in subject.at ? subject.at.cue : subject.at.edge, subject.at.offsetFrames && `${subject.at.offsetFrames}f`].filter(Boolean).join(' / ');
    case 'blockout': return `${subject.composition} / ${subject.scene}`;
    default: return `${subject.design} / ${subject.preset} / ${subject.variant}`;
  }
}

function valueText(value: ReviewTuningDifference['before']): string {
  if (typeof value === 'number') return String(Number(value.toPrecision(6)));
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function takeValuesText(values: TuningValues, original: TuningValues) {
  const changed = Object.entries(values).filter(([id, v]) => JSON.stringify(v) !== JSON.stringify(original[id]));
  return changed.map(([id, v]) => `${id} ${valueText(v)}`).join(' · ') || 'Original values';
}

function changeText(d: ReviewTuningDifference) {
  if (!d.edge) return `${d.label} ${valueText(d.before)} → ${valueText(d.after)}${d.unit ? ' ' + d.unit : ''}`;
  const frames = d.edge.after - d.edge.before;
  const timing = frames ? `${Math.abs(frames)} ${Math.abs(frames) === 1 ? 'frame' : 'frames'} ${frames < 0 ? 'earlier' : 'later'}` : 'same frame';
  const scene = d.edge.scene.charAt(0).toUpperCase() + d.edge.scene.slice(1);
  return [scene, `${d.label} · ${timing}`, ...(!d.edge.changesSceneEnd ? ['scene end unchanged'] : [])].join(' · ');
}

/** Latest epoch first within each subject. A signed epoch keeps its signature when later source starts a fresh round. */
export function reviewTuningHandoff(file: ReviewFile, sourceEpoch?: string) {
  const decisions = file.decisions.toSorted((a, b) => a.topic.localeCompare(b.topic) || b.at.localeCompare(a.at));
  const topics = new Set<string>();
  return decisions.flatMap(d => {
    const record = d.tuning;
    if (!record) return [];
    const subject = reviewTuningSubjectName(record.current.round.subject);
    const stale = (sourceEpoch !== undefined && sourceEpoch !== record.current.round.epoch) || topics.has(d.topic) || d.state === 'withdrawn';
    topics.add(d.topic);
    const landed = record.arrival?.carriedDraft || record.operations.some(op => op.landed);
    const unsigned = landed ? 'landed, unsigned' : 'no landings yet, unsigned';
    const status = d.decided ? 'signed' : unsigned;
    const summary = [record.differences.map(changeText).join(' · ') || subject, status, ...(stale ? ['source changed'] : [])].join(' · ');
    const notes = file.threads.filter(t => t.anchor.tuningDecision === d.id || (t.anchor.on === 'decision' && t.anchor.decision === d.id));
    return [{ summary, subject, decisionId: d.id, state: d.state, stale, ...record, signed: d.decided?.tuning, notes }];
  });
}

export function formatReviewTuningHandoff(rounds: ReturnType<typeof reviewTuningHandoff>) {
  return rounds.map(r => [
    r.summary,
    `  ${r.subject} · #${r.decisionId} · revision ${r.current.revision} · source ${r.current.round.epoch.slice(0, 12)}`,
    ...(r.arrival ? [`  From #${r.arrival.from} · revision ${r.arrival.revision}`, ...r.arrival.changes.map(c =>
      `    ${controlChangeText(c)} (${c.id})` + (c.kind === 'baked' ? ` · ${c.proof.cue} · f${c.proof.previous.frame} → f${c.proof.source.frame}` : ''))] : []),
    ...(r.arrival?.issues ?? []).map(issue => `    ${carryIssueText(issue)}`),
    ...r.differences.map(d => `  ${d.id} · ${valueText(d.before)} → ${valueText(d.after)}${d.unit ? ' ' + d.unit : ''}${d.edge ? ` · frame ${d.edge.before} → ${d.edge.after}` : ''}`),
    ...(r.bakeIntent ? [`  ${r.bakeIntent.instruction}`, ...r.bakeIntent.breakages.map(b => `    f${b.from}–${b.end - 1} · ${b.label}`)] : []),
    ...r.kept.map(t => `  Kept ${t.label} (${t.key}) · ${takeValuesText(t.values, r.original.values)}`),
    ...r.pairs.map(p => `  Compared ${p.a.label} / ${p.b.label} · ${p.answer === 'indistinguishable' ? "can't tell" : 'used ' + p[p.answer].label}`),
    ...r.notes.map(n => {
      const ctx = n.anchor.tuning;
      const where = ctx ? ` · ${ctx.seen.side}, ${ctx.seen.quality}, frame ${ctx.seen.frame}${ctx.target ? ' · ' + ctx.target : ''} · ${takeValuesText(ctx.snapshot.values, r.original.values)}` : '';
      return `  Note #${n.id} · ${n.state}${where} · ${n.entries[0].text}`;
    }),
    ...(r.signed ? [`  Signed on ${r.signed.seen.side} · ${r.signed.seen.quality} · frame ${r.signed.seen.frame}`] : []),
  ].join('\n')).join('\n\n') || 'No landings yet.';
}
