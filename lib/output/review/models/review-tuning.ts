import type { ContactEvidence } from '#lib/platform/tuning/models/pose-joint.ts';
import type { RoundArrival, RoundControl } from './review-tuning-arrival.ts';
import type { ResolvedTuning, TuningChange, TuningNoteContext, TuningRoundKey, TuningSeen, TuningSnapshot, TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { tuningSnapshotDigest } from '#lib/platform/tuning/models/tuning-values.ts';
import type { ReviewOp } from './review-ops.ts';
import { parseProjectRef } from '#lib/platform/project/models/project-ref.ts';
import type { ReviewAuthor, ReviewMark, ReviewPoint } from './review-threads.ts';

export type ReviewTuningDifference = {
  id: string; label: string; before: TuningValues[string]; after: TuningValues[string]; unit?: string;
  edge?: { scene: string; before: number; after: number; changesSceneEnd: boolean };
};

/** Stable authoring identity read with each saved take. Samplers stay in that round's source generation. */
export function performanceSchema(resolved: ResolvedTuning<unknown>) {
  if (!resolved.objects) return undefined;
  return {version: 1 as const, parts: resolved.objects.map(part => ({id:part.id,properties:part.properties.map(p => {
    const track = resolved.propertyTracks?.find(t => t.id === p.id);
    const action = resolved.actionStrips?.find(t => t.id === p.id);
    return {id:p.id, kind:p.editor.view, ...(track && {clock:track.clock.id ?? track.id, drivers:track.drivers}),
      ...(action && {definition:action.definition ?? action.id, writes:action.writes})};
  })}))};
}
export type ReviewTuningRecord = {
  performance?: ReturnType<typeof performanceSchema>;
  current: TuningSnapshot; original: TuningTake; presets: readonly TuningTake[]; kept: TuningTake[];
  frames?: number; controls?: RoundControl[]; arrival?: RoundArrival;
  bakeIntent?: { instruction: string; breakages: { id: string; label: string; from: number; end: number; samples?: (ContactEvidence & {frame: number})[] }[] };
  differences: ReviewTuningDifference[];
  pairs: Extract<TuningChange, { kind: 'pair' }>[];
  operations: { id: string; digest: string; kind: TuningChange['kind'] | 'note'; landed: boolean; at: string; author: ReviewAuthor; revision: number }[];
};

export type ReviewTuningSignature = { decision: string; observedRevision: number; snapshot: TuningSnapshot; seen: TuningSeen };

/** The checkout scopes the store. A source edit starts another epoch of the same subject's topic. */
export function reviewTuningTopic(round: TuningRoundKey): string {
  let subject = round.subject;
  if (subject.kind === 'frame' && subject.at.offsetFrames === 0) {
    const { offsetFrames: _zero, ...at } = subject.at;
    subject = { ...subject, at };
  }
  return 'tuning-' + tuningSnapshotDigest({ round: { ...round, subject, project: parseProjectRef(round.project).project, epoch: '' }, values: {}, revision: 0 });
}

type AddNote = Extract<ReviewOp, { op: 'thread.add' }>;
/** For an unrendered subject the composer sends a project anchor and its optional drawing. The store binds it to the elected decision. */
export type ReviewTuningNote = Omit<AddNote, 'anchor'> & {
  anchor: Extract<AddNote['anchor'], { on: 'video' | 'still' }> | { on: 'project'; point?: ReviewPoint; marks?: ReviewMark[] };
  context: TuningNoteContext; operationId: string; expectedRevision: number;
};
