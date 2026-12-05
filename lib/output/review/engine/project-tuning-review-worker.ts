import { postTuningRound } from './review-round-declaration.ts';
import { latestTuningDecision, startTuningRound } from './review-round-carry.ts';
import { readReviewFile } from './review-file.ts';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import { tuningSourceEpoch } from '#lib/output/render/engine/tuning-source-epoch.ts';
import { reviewTuningTopic } from '../models/review-tuning.ts';
import { reviewedTuningRender } from './reviewed-tuning-render.ts';
import type { Tuning, TuningSubject } from '#lib/platform/tuning/models/tuning.ts';
import type { ProjectTuningRequest } from './project-tuning-review.ts';
import { tuningReview } from './review-tuning.ts';

// SAFETY: projectTuningReview is the only launcher and validates the project location before starting this worker.
const { at, request } = workerData as ProjectTuningRequest;
function roundOf(input: ProjectTuningRequest['request']) {
  if ('round' in input) return input.round;
  return input.kind === 'write' ? input.op.round : input.op.context.snapshot.round;
}
const key = roundOf(request);
const epoch = () => tuningSourceEpoch(at.project);
const round = { ...key, epoch: epoch() };
await import('#lib/output/render/engine/tsx-test-hooks.ts');
const modulePath = join(at.dir, key.subject.kind === 'still' ? 'stills.tsx' : 'video.tsx');
// SAFETY: the named tuning export is the project's authored Tuning declaration. Its own resolver checks subject identity.
const { tuning } = await import(pathToFileURL(modulePath).href) as { tuning?: Tuning<unknown> & { bindings?: readonly { subject: TuningSubject; path: string }[] } };
if (!tuning) throw new Error('This subject has no tuning declaration');
const binding = tuning.bindings?.find(b => reviewTuningTopic({ ...round, subject: b.subject }) === reviewTuningTopic(round));
if (tuning.bindings && !binding) throw new Error('No tuning binding for this subject');
const source = { round, tuning, epoch };
const review = tuningReview(at, { ...source,
  reviewedRender: (snapshot, seen) => binding && reviewedTuningRender(at, binding.path, tuning, snapshot, seen) });
async function respond(input: ProjectTuningRequest['request']) {
  if (input.kind === 'declare') return postTuningRound(at, source, input.declaration);
  if (input.kind === 'arrival') {
    const prior = latestTuningDecision(readReviewFile(at.dir), round);
    if (round.epoch !== input.round.epoch || prior?.tuning?.current.round.epoch === round.epoch) return undefined;
    return startTuningRound(prior, round, source.tuning).arrival;
  }
  if (input.kind === 'read') return review.read(input.round);
  return input.kind === 'write' ? review.write(input.op) : review.addNote(input.op);
}
parentPort?.postMessage(await respond(request), []);
