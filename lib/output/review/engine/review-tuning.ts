import { latestTuningDecision, startTuningRound } from './review-round-carry.ts';
import { tuningBakeIntent } from './tuning-bake-intent.ts';
import { parseProjectRef } from '#lib/platform/project/models/project-ref.ts';
// The project worker supplies the authored binding. Only its evidence and complete JSON values enter review records.
import { createHash } from 'node:crypto';
import type { Tuning, TuningJson, TuningNoteContext, TuningReview, TuningRoundKey, TuningRoundView, TuningSnapshot, TuningTake, TuningValues, TuningWrite } from '#lib/platform/tuning/models/tuning.ts';
import { canonicalTuningValues, tuningSnapshotDigest } from '#lib/platform/tuning/models/tuning-values.ts';
import { applyReviewOpsToFile, ReviewOpRefused, type ReviewOp } from '../models/review-ops.ts';
import type { ReviewDecision, ReviewFile, ReviewSignoff } from '../models/review-threads.ts';
import { performanceSchema, reviewTuningTopic, type ReviewTuningDifference, type ReviewTuningRecord, type ReviewTuningNote } from '../models/review-tuning.ts';
import { reviewTuningSubjectName } from '../models/review-tuning-handoff.ts';
import type { ProjectLocation } from './project-media.ts';
import { newReviewId, readReviewFile, updateReviewFile } from './review-file.ts';

/** Called in the owning checkout. epoch() samples the current source generation again inside the write lock. */
export type ReviewTuningSource = {
  round: TuningRoundKey; tuning: Tuning<unknown>; epoch(): string;
  /** Return a signable render only for the exact displayed subject, values and bytes. A live draft has none. */
  reviewedRender?(snapshot: TuningSnapshot, seen: TuningNoteContext['seen']): Omit<Extract<ReviewSignoff, { on: 'render' }>, 'at' | 'tuning'> | undefined;
};

const refuse = (message: string): never => { throw new ReviewOpRefused(message); };

function decisionFor(file: ReviewFile, round: TuningRoundKey) {
  const latest = latestTuningDecision(file, round);
  return latest?.state !== 'withdrawn' && latest?.tuning?.current.round.epoch === round.epoch ? latest : undefined;
}

function tuningRoundView(file: ReviewFile, source: ReviewTuningSource): TuningRoundView {
  const decision = decisionFor(file, source.round), record = decision?.tuning;
  if (decision && record) return { state: decision.state === 'decided' ? 'decided' : 'open', decisionId: decision.id,
    current: record.current, original: record.original, takes: [...record.presets, ...record.kept], carryIssues: record.arrival?.issues };
  const { original, current, kept, arrival } = startTuningRound(latestTuningDecision(file, source.round), source.round, source.tuning);
  return { state: 'available', original, current, takes: [...source.tuning.presets, ...kept], carryIssues: arrival?.issues };
}

export function createTuningDecision(file: ReviewFile, at: string, source: ReviewTuningSource): ReviewDecision & { tuning: ReviewTuningRecord } {
  let id = newReviewId();
  while (file.threads.some(t => t.id === id) || file.decisions.some(d => d.id === id)) id = newReviewId();
  const seed = startTuningRound(latestTuningDecision(file, source.round), source.round, source.tuning);
  const candidate = source.tuning.resolve(source.round.subject, seed.current.values);
  return { id, at, topic: reviewTuningTopic(source.round), question: `Which settings should go into ${reviewTuningSubjectName(source.round.subject)}?`, state: 'open', choose: 'one',
    tuning: { ...seed, performance: performanceSchema(candidate), frames: candidate.frames, bakeIntent: tuningBakeIntent(candidate), presets: source.tuning.presets, differences: differences(source, seed.original.values, seed.current.values), pairs: [], operations: [] },
    candidates: [seed.original, { key: 'current', label: 'Current', values: seed.current.values }].map(t => ({ key: t.key, label: t.label, meta: {}, text: JSON.stringify(t.values) })) };
}

function digest(round: TuningRoundKey, data: TuningJson) {
  return tuningSnapshotDigest({ round, revision: 0, values: { data } });
}

function differences(source: ReviewTuningSource, before: TuningValues, after: TuningValues): ReviewTuningDifference[] {
  const { round, tuning } = source;
  const original = tuning.resolve(round.subject, before), current = tuning.resolve(round.subject, after);
  return tuning.knobs.flatMap(({ id, label, unit }) => {
    if (digest(round, before[id]) === digest(round, after[id])) return [];
    const first = original.lanes.find(l => l.id === id)?.grip, last = current.lanes.find(l => l.id === id)?.grip;
    const edge = first && last && { scene: last.edge.span[last.edge.grip].scene, before: first.frame, after: last.frame, changesSceneEnd: last.edge.changesSceneEnd };
    return [{ id, label, before: before[id], after: after[id], unit, ...(edge && { edge }) }];
  });
}

function validatedTake(source: ReviewTuningSource, take: TuningTake): TuningTake {
  if (!take.key.trim() || !take.label.trim()) refuse('a take needs a key and a label');
  const values = canonicalTuningValues(source.tuning.knobs, take.values);
  source.tuning.resolve(source.round.subject,values);
  return { ...take, values };
}

function checkSeen(source: ReviewTuningSource, values: TuningValues, seen: TuningNoteContext['seen']) {
  const { frames } = source.tuning.resolve(source.round.subject, values);
  if (!Number.isSafeInteger(seen.frame) || seen.frame < 0 || seen.frame >= frames) refuse('viewed frame is outside this take');
  if (!['A', 'B'].includes(seen.side) || !['draft', 'proxy', 'checked'].includes(seen.quality)) refuse('unknown viewing side or quality');
}

function applyChange(source: ReviewTuningSource, decision: ReviewDecision, record: ReviewTuningRecord, change: TuningWrite['change'], at: string): ReviewSignoff | undefined {
  const { current } = record;
  if (change.kind === 'sign') {
    const values = canonicalTuningValues(source.tuning.knobs, change.values);
    if (digest(source.round, values) !== digest(source.round, current.values)) refuse('land the viewed values before signing them');
    checkSeen(source, values, change.seen);
    const tuning = { decision: decision.id, observedRevision: current.revision - 1, snapshot: current, seen: change.seen };
    decision.state = 'decided';
    decision.decided = { at, picks: ['current'], tuning };
    const selected = decision.candidates.find(c => c.key === 'current');
    if (selected) selected.verdict = 'pick';
    const render = source.reviewedRender?.(current, change.seen);
    if (render && change.seen.quality === 'checked' && render.hash === change.seen.imageHash) return { ...render, at, tuning };
    return undefined;
  }
  if (change.kind === 'keep') {
    const take = validatedTake(source, change.take);
    if (['original', 'current', ...record.presets.map(t => t.key), ...record.kept.map(t => t.key)].includes(take.key)) refuse('this take key is already in use');
    record.kept.push(take);
    return undefined;
  }
  let values: TuningValues;
  if (change.kind === 'pair') {
    const pair = { ...change, a: validatedTake(source, change.a), b: validatedTake(source, change.b) };
    record.pairs.push(pair);
    if (pair.answer === 'indistinguishable') return undefined;
    values = pair[pair.answer].values;
  } else values = canonicalTuningValues(source.tuning.knobs, change.values);
  record.current = { ...current, values };
  const candidate = source.tuning.resolve(source.round.subject, values);
  record.frames = candidate.frames;
  record.bakeIntent = tuningBakeIntent(candidate);
  record.differences = differences(source, record.original.values, values);
  const selected = decision.candidates.find(c => c.key === 'current');
  if (selected) selected.text = JSON.stringify(values);
  return undefined;
}

function tuningThreadOp(source: ReviewTuningSource, op: ReviewTuningNote, decisionId: string): ReviewOp {
  const { snapshot, seen } = op.context;
  if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 || snapshot.revision > op.expectedRevision) refuse('invalid viewed revision');
  const values = canonicalTuningValues(source.tuning.knobs, snapshot.values);
  checkSeen(source, values, seen);
  const anchor = op.anchor.on === 'project' ? { ...op.anchor, on: 'decision' as const, decision: decisionId } : op.anchor;
  return { op: 'thread.add', id: op.id, text: op.text, kind: op.kind, image: op.image,
    anchor: { ...anchor, tuningDecision: decisionId, tuning: { ...op.context, snapshot: { ...snapshot, values } } } };
}

type Mutation = TuningWrite | ReviewTuningNote;

function mutationDigest(round: TuningRoundKey, op: Mutation) {
  if ('change' in op) return digest(round, { expectedRevision: op.expectedRevision, change: op.change });
  const { image, ...note } = op;
  return digest(round, { ...note, image: image ? createHash('sha256').update(image).digest('hex') : null });
}

/** The read/write part of TuningReview plus the stage composer's atomic thread.add. */
export function tuningReview(at: ProjectLocation, source: ReviewTuningSource): Pick<TuningReview, 'read' | 'write'> & {
  addNote(op: ReviewTuningNote): ReturnType<TuningReview['write']>;
} {
  const { round } = source;
  const topic = reviewTuningTopic(round);
  function verify(key: TuningRoundKey) {
    const ref = parseProjectRef(key.project);
    if (at.project !== ref.project || (ref.checkout !== null && at.checkout !== ref.checkout) || reviewTuningTopic(key) !== topic) refuse('this tuning subject belongs to another review');
    if (source.epoch() !== round.epoch) refuse('source changed; reload the tuning binding');
  }
  async function write(op: Mutation): ReturnType<TuningReview['write']> {
    const key = 'change' in op ? op.round : op.context.snapshot.round;
    const fingerprint = mutationDigest(key, op);
    if (!op.operationId.trim() || !Number.isSafeInteger(op.expectedRevision) || op.expectedRevision < 0) refuse('a write needs an operation ID and observed revision');
    let result: 'saved' | 'conflict' = 'saved';
    const saved = updateReviewFile(at, 'reviewer', (file, context) => {
      verify(key);
      const previous = decisionFor(file, round);
      const unchanged = { file, writes: [], deletes: [], changed: [] };
      const receipt = previous?.tuning?.operations.find(r => r.id === op.operationId);
      if (receipt && key.epoch === round.epoch) {
        if (receipt.digest !== fingerprint) refuse('this operation ID was already used for another edit');
        return unchanged;
      }
      if (key.epoch !== round.epoch || op.expectedRevision !== (previous?.tuning?.current.revision ?? 0) || (previous && previous.state !== 'open')) {
        result = 'conflict';
        return unchanged;
      }
      const decision = previous ? structuredClone(previous) : createTuningDecision(file, context.now, source);
      const record = decision.tuning ?? refuse('missing tuning record');
      record.current = { ...record.current, revision: record.current.revision + 1 };
      const decisions = file.decisions.filter(d => d.id !== decision.id).map(d => d.topic === topic && d.state === 'open' && d.tuning
        ? Object.assign({}, d, { state: 'withdrawn' as const, withdrawn: { at: context.now, reason: 'Source changed' } }) : d);
      const next = { ...file, decisions: [...decisions, decision] };
      const ops: ReviewOp[] = [];
      if ('change' in op) {
        const signoff = applyChange(source, decision, record, op.change, context.now);
        if (signoff) ops.push({ op: 'signoff', signoff });
      } else {
        ops.push(tuningThreadOp(source, op, decision.id));
      }
      const landed = 'change' in op && (op.change.kind === 'land' || (op.change.kind === 'pair' && op.change.answer !== 'indistinguishable'));
      record.operations.push({ landed, id: op.operationId, digest: fingerprint, kind: 'change' in op ? op.change.kind : 'note', at: context.now, author: context.author, revision: record.current.revision });
      const applied = applyReviewOpsToFile(next, ops, context);
      if ('conflict' in applied) return applied;
      if (source.epoch() !== round.epoch) refuse('source changed before saving; reload the tuning binding');
      applied.changed.push(decision.id);
      return applied;
    });
    if ('conflict' in saved) throw new Error('unexpected thread edit in tuning batch');
    return { result, view: structuredClone(tuningRoundView(saved.file, source)) };
  }
  return {
    async read(key) {
      verify(key);
      if (key.epoch !== round.epoch) refuse('The source changed. Reload to review its current controls.');
      return structuredClone(tuningRoundView(readReviewFile(at.dir), source));
    },
    write, addNote: write,
  };
}
