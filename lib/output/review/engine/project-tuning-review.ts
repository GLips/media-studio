import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { TuningReview, TuningRoundKey, TuningRoundView, TuningWrite } from '#lib/platform/tuning/models/tuning.ts';
import type { ReviewTuningNote } from '../models/review-tuning.ts';
import type { ProjectLocation } from './project-media.ts';

type Read = { kind: 'read'; round: TuningRoundKey };
type Write = { kind: 'write'; op: TuningWrite } | { kind: 'note'; op: ReviewTuningNote };
export type ProjectTuningRequest = { at: ProjectLocation; request: Read | Write };
type Saved = Awaited<ReturnType<TuningReview['write']>>;

export function projectTuningReview(at: ProjectLocation, request: Read): Promise<TuningRoundView>;
export function projectTuningReview(at: ProjectLocation, request: Write): Promise<Saved>;
/** Run authored validators and bindings in a fresh worker of the checkout that owns the project. */
export function projectTuningReview(at: ProjectLocation, request: Read | Write): Promise<TuningRoundView | Saved> {
  const script = resolve(at.dir, '../../../lib/output/review/engine/project-tuning-review-worker.ts');
  return new Promise((accept, reject) => {
    const worker = new Worker(script, { execArgv: [], workerData: { at, request } satisfies ProjectTuningRequest });
    worker.once('message', (reply: TuningRoundView | Saved) => { accept(reply); void worker.terminate(); });
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error(`Project tuning worker exited before replying (${code})`)));
  });
}
