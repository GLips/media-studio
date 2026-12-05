import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { dirname, resolve } from 'node:path';
import { Schema } from 'effect';
import type { TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { sameTuningValue } from '#lib/platform/tuning/models/tuning-values.ts';
import type { BakeProof, ControlChange, RoundPlate } from '../models/review-tuning-arrival.ts';
import type { ReviewOpsApplied } from '../models/review-ops.ts';
import type { ReviewThread } from '../models/review-threads.ts';
import { reviewTuningTopic, type ReviewTuningRecord } from '../models/review-tuning.ts';
import type { ProjectLocation } from './project-media.ts';
import { updateReviewFile } from './review-file.ts';
import { createTuningDecision, type ReviewTuningSource } from './review-tuning.ts';

const ordinal = Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)));
const name = Schema.NonEmptyString;
const plate = Schema.Struct({ frame: ordinal, png: name });
const change = Schema.Union([
  Schema.Struct({ id: name, kind: Schema.Literals(['retained', 'changed', 'added', 'retired']) }),
  Schema.Struct({ id: name, kind: Schema.Literal('baked'), cue: name, previous: plate, source: plate }),
]);
const declaration = Schema.Struct({ from: name, revision: ordinal, epoch: name, changes: Schema.Array(change),
  pins: Schema.optionalKey(Schema.Array(Schema.Struct({ id: name, frame: ordinal, png: name }))) });

/** CLI evidence paths are relative to the declaration. Archive the submitted pair by content in the same batch as its receipt. */
export function readRoundDeclaration(path: string) {
  const input = Schema.decodeUnknownSync(declaration)(JSON.parse(readFileSync(path, 'utf8')));
  const images = new Map<string, Uint8Array>();
  function archive({ frame, png }: typeof plate.Type, prefix = ''): RoundPlate {
    const bytes = readFileSync(resolve(dirname(path), png));
    if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error(`Expected a PNG frame at ${png}`);
    const image = 'review/frames/' + prefix + createHash('sha256').update(bytes).digest('hex') + '.png';
    images.set(image, bytes);
    return { frame, image };
  }
  const changes = input.changes.map(entry => entry.kind === 'baked'
    ? { id: entry.id, kind: entry.kind, proof: { cue: entry.cue, previous: archive(entry.previous), source: archive(entry.source) } satisfies BakeProof }
    : entry);
  const pins = input.pins?.map(pin => ({ id: pin.id, ...archive(pin, createHash('sha256').update(pin.id).digest('hex') + '-') })) ?? [];
  return { ...input, changes, pins, writes: Array.from(images, ([image, bytes]) => ({ path: image, bytes })) };
}
export type RoundDeclaration = ReturnType<typeof readRoundDeclaration>;

function declaredChanges(previous: ReviewTuningRecord, source: { values: TuningValues; frames: number }, hasLanding: boolean, inferred: readonly ControlChange[], declared: RoundDeclaration['changes']) {
  const remaining = new Map(inferred.map(c => [c.id, c]));
  const changes: ControlChange[] = [];
  for (const entry of declared) {
    const found = remaining.get(entry.id);
    if (!found) throw new Error(`Unknown or repeated control ${entry.id}`);
    remaining.delete(entry.id);
    if (entry.kind === 'baked') {
      if (!Object.hasOwn(previous.current.values, entry.id) || !hasLanding) throw new Error(`No landing for ${entry.id}`);
      if (found.kind === 'changed' || found.kind === 'unverified') throw new Error(`${entry.id} needs a fresh landing`);
      if (Object.hasOwn(source.values, entry.id) && !isDeepStrictEqual(source.values[entry.id], previous.current.values[entry.id])) throw new Error(`New source default for ${entry.id} differs from its declared bake`);
      if (entry.proof.source.frame >= source.frames || (previous.frames !== undefined && entry.proof.previous.frame >= previous.frames)) throw new Error('Proof frame outside this subject');
      const difference = previous.differences.find(d => d.id === entry.id);
      changes.push({ ...found, kind: 'baked', proof: entry.proof, value: previous.current.values[entry.id], unit: difference?.unit ?? previous.controls?.find(c => c.id === entry.id)?.unit,
        deltaFrames: difference?.edge && difference.edge.after - difference.edge.before });
    } else {
      const expected = entry.kind === 'retired' ? 'removed' : entry.kind;
      if (found.kind !== expected && !(entry.kind === 'changed' && (found.kind === 'retained' || found.kind === 'unverified'))) throw new Error(`${entry.id} is ${found.kind}, cannot declare ${entry.kind}`);
      changes.push({ ...found, kind: entry.kind });
    }
  }
  return [...changes, ...remaining.values()];
}

function attachPinFrames(original: ReviewThread[], from: string, pins: RoundDeclaration['pins']) {
  const threads = original.slice();
  for (const pin of pins) {
    const index = threads.findIndex(t => t.id === pin.id);
    const thread = threads[index], anchor = thread?.anchor;
    if (!anchor?.tuning || anchor.tuningDecision !== from || anchor.tuning.seen.frame !== pin.frame
      || (anchor.on !== 'video' && anchor.on !== 'decision' && anchor.on !== 'still')) throw new Error(`Pin ${pin.id} does not belong to this frame and landing round`);
    if (anchor.image && anchor.image !== pin.image) throw new Error(`Pin ${pin.id} already has a different frame`);
    threads[index] = { ...thread, anchor: { ...anchor, image: pin.image } };
  }
  return threads;
}

export function postTuningRound(at: ProjectLocation, source: ReviewTuningSource, input: RoundDeclaration) {
  const saved = updateReviewFile(at, 'agent', (file, ctx): ReviewOpsApplied => {
    const topic = reviewTuningTopic(source.round);
    const history = file.decisions.filter(d => d.topic === topic && d.tuning);
    const current = history.at(-1);
    const exists = current?.tuning?.current.round.epoch === source.round.epoch;
    const prior = exists ? history.at(-2) : current;
    const record = prior?.tuning;
    if (!record || prior?.id !== input.from || record.current.revision !== input.revision) throw new Error('Source landing or revision changed. Read the round history again.');
    if (source.round.epoch !== input.epoch || source.epoch() !== input.epoch) throw new Error('Destination source changed. Read the source epoch again.');
    const previousFile = exists ? { ...file, decisions: file.decisions.filter(d => d.id !== current?.id) } : file;
    const next = createTuningDecision(previousFile, ctx.now, source);
    const inferred = next.tuning.arrival;
    if (!inferred) throw new Error('A declaration needs a preceding round');
    const hasLanding = !!prior.decided?.tuning || !!record.arrival?.carriedDraft || record.operations.some(op => op.landed);
    const values = next.tuning.original.values;
    const changes = declaredChanges(record, { values, frames: source.tuning.resolve(source.round.subject, values).frames }, hasLanding, inferred.changes, input.changes);
    // A declared proof accounts for that exact setting even if the control itself was retired.
    const issues = inferred.issues?.filter(issue => !changes.some(c => c.kind === 'baked' && c.id === issue.id && c.value !== undefined && sameTuningValue(c.value, issue.value)));
    next.tuning.arrival = { ...inferred, changes, issues };
    const threads = attachPinFrames(file.threads, prior.id, input.pins);
    if (exists) {
      if (JSON.stringify(threads) === JSON.stringify(file.threads) && JSON.stringify(current?.tuning?.arrival) === JSON.stringify(next.tuning.arrival)) return { file, writes: [], deletes: [], changed: [] };
      throw new Error('This round already has a receipt or reviewer activity');
    }
    const decisions = file.decisions.map(d => d === prior && d.state === 'open'
      ? { ...d, state: 'withdrawn' as const, withdrawn: { at: ctx.now, reason: 'Source changed' } } : d);
    if (source.epoch() !== input.epoch) throw new Error('Source changed while posting the round');
    return { file: { ...file, threads, decisions: [...decisions, next] }, writes: input.writes, deletes: [], changed: [next.id] };
  });
  if ('conflict' in saved) throw new Error('Concurrent review change');
}
