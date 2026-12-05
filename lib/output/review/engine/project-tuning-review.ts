import type { RoundDeclaration } from './review-round-declaration.ts';
import type { ReviewFile } from '../models/review-threads.ts';
import { inferControlChanges, type RoundControl } from '../models/review-tuning-arrival.ts';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { TuningReview, TuningRoundKey, TuningRoundView, TuningWrite } from '#lib/platform/tuning/models/tuning.ts';
import type { ReviewTuningNote } from '../models/review-tuning.ts';
import type { ProjectLocation } from './project-media.ts';

type Read = { kind: 'read'; round: TuningRoundKey };
type Write = { kind: 'write'; op: TuningWrite } | { kind: 'note'; op: ReviewTuningNote };
type Describe = { kind: 'controls'; round: TuningRoundKey };
type Declare = { kind: 'declare'; round: TuningRoundKey; declaration: RoundDeclaration };
export type ProjectTuningRequest = { at: ProjectLocation; request: Read | Write | Describe | Declare };
type Saved = Awaited<ReturnType<TuningReview['write']>>;
type Reply = TuningRoundView | Saved | RoundControl[] | void;

export function projectTuningReview(at: ProjectLocation, request: Read): Promise<TuningRoundView>;
export function projectTuningReview(at: ProjectLocation, request: Write): Promise<Saved>;
export function projectTuningReview(at: ProjectLocation, request: Describe): Promise<RoundControl[]>;
export function projectTuningReview(at: ProjectLocation, request: Declare): Promise<void>;
/** Run authored validators and bindings in a fresh worker of the checkout that owns the project. */
export function projectTuningReview(at: ProjectLocation, request: ProjectTuningRequest['request']): Promise<Reply> {
  const script = resolve(at.dir, '../../../lib/output/review/engine/project-tuning-review-worker.ts');
  return new Promise((accept, reject) => {
    const worker = new Worker(script, { execArgv: [], workerData: { at, request } satisfies ProjectTuningRequest });
    worker.once('message', (reply: Reply) => { accept(reply); void worker.terminate(); });
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error(`Project tuning worker exited before replying (${code})`)));
  });
}

/** Describe still-virtual arrivals for CLI readers without forcing a review write on open. */
export async function pendingTuningArrivals(at: ProjectLocation, file: ReviewFile, epoch: string) {
  const latest = new Map(file.decisions.filter(d => d.tuning).map(d => [d.topic, d]));
  const pending = await Promise.all(Array.from(latest.values(), async decision => {
    const record = decision.tuning;
    if (!record || record.current.round.epoch === epoch) return [];
    const round = { ...record.current.round, epoch };
    const origin = { subject: round.subject, from: decision.id, revision: record.current.revision };
    try {
      const controls = await projectTuningReview(at, { kind: 'controls', round });
      return [{ ...origin, unavailable: undefined, changes: inferControlChanges(record, controls) }];
    } catch (error) {
      // A retired or temporarily unbuildable binding still has a readable receipt on disk.
      return [{ ...origin, unavailable: error instanceof Error ? error.message : String(error), changes: [] }];
    }
  }));
  return pending.flat();
}
