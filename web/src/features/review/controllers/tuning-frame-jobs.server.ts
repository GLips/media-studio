import { isDeepStrictEqual } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import type { TuningFrameJob, TuningFrameRequest, TuningRoundKey } from '#lib/platform/tuning/models/tuning.ts';
import { tuningSnapshotDigest } from '#lib/platform/tuning/models/tuning-values.ts';

type Draw = (project: string, request: TuningFrameRequest, drawing: () => void, signal: AbortSignal) => Promise<Buffer>;
type Entry = { job: TuningFrameJob; project: string; key: string; bytes: number; finished: number; worker: AbortController };
const expired = 'Source or media changed. Request a frame from the current draft.';

/** One store per web process. Project paths and observed epochs come only from the server's source loader. */
export function createTuningFrameJobs({ maxEntries = 32, maxBytes = 64 * 1024 * 1024, maxPending = 8 } = {}) {
  const epochs = new Map<string, string>();
  const entries = new Map<string, Entry>();
  const reusable = new Map<string, Entry>();
  const completed = new Map<string, Entry>();
  let bytes = 0, pending = 0, sequence = 0;

  function forgetKey(entry: Entry) {
    if (reusable.get(entry.key) === entry) reusable.delete(entry.key);
  }

  function remember(entry: Entry) {
    completed.delete(entry.job.id);
    completed.set(entry.job.id, entry);
  }

  function finish(entry: Entry) {
    bytes += entry.bytes;
    remember(entry);
    for (const [id, oldest] of completed) {
      if (completed.size <= maxEntries && bytes <= maxBytes) break;
      bytes -= oldest.bytes;
      forgetKey(oldest);
      completed.delete(id);
      entries.delete(id);
    }
  }

  function fail(entry: Entry, reason: string) {
    forgetKey(entry);
    if (completed.delete(entry.job.id)) bytes -= entry.bytes;
    entry.bytes = 0;
    entry.job = { id: entry.job.id, request: entry.job.request, state: 'failed', reason };
    finish(entry);
  }

  return {
    /** Publish a server-observed epoch; pass null on invalidation until the new fingerprint is known.
     * Without observation requests draw independently. Their bytes remain accessible by immutable job ID. */
    setGeneration(project: string, epoch: string | null) {
      if (epoch !== null && epochs.get(project) === epoch) return;
      if (epoch === null) epochs.delete(project);
      else epochs.set(project, epoch);
      for (const entry of entries.values()) {
        if (entry.project !== project || entry.job.state === 'failed') continue;
        entry.worker.abort();
        fail(entry, expired);
      }
    },

    requestFrame(project: string, input: TuningFrameRequest, draw: Draw): TuningFrameJob {
      if (!Number.isSafeInteger(input.frame) || input.frame < 0) throw new Error('Expected a nonnegative frame number');
      const epoch = epochs.get(project);
      if (epoch !== undefined && epoch !== input.round.epoch) throw new Error(expired);
      const digest = tuningSnapshotDigest({ round: input.round, values: input.values, revision: 0 });
      const key = JSON.stringify([project, digest, input.frame, 'png', 'full-size/reference']);
      const hit = reusable.get(key);
      if (hit) {
        if (hit.job.state === 'ready') remember(hit);
        return hit.job;
      }
      if (pending >= maxPending) throw new Error('The checked-frame queue is full. Retry when a job finishes.');
      const request = structuredClone(input), id = randomUUID();
      const job: TuningFrameJob = { request, id, state: 'queued' };
      const entry: Entry = { job, project, key, bytes: 0, finished: 0, worker: new AbortController() };
      entries.set(id, entry);
      if (epoch !== undefined) reusable.set(key, entry);
      pending++;
      void (async () => {
        try {
          const png = await draw(project, request, () => {
            if (entry.job.state === 'queued') entry.job = { request, id, state: 'drawing' };
          }, entry.worker.signal);
          if (entry.job.state === 'failed') return;
          const imageUrl = 'data:image/png;base64,' + png.toString('base64');
          if (imageUrl.length > maxBytes) throw new Error('The checked frame exceeds the image cache capacity.');
          entry.job = { request, id, state: 'ready', imageUrl, imageHash: createHash('sha256').update(png).digest('hex') };
          entry.bytes = imageUrl.length;
          entry.finished = ++sequence;
          finish(entry);
        } catch (error) {
          if (entry.job.state !== 'failed') fail(entry, error instanceof Error ? error.message : String(error));
        } finally {
          pending--;
        }
      })();
      return job;
    },

    lastChecked(project: string, round: TuningRoundKey) {
      let latest = 0;
      let proof = null;
      for (const entry of completed.values()) {
        const { job } = entry;
        if (entry.project === project && entry.finished > latest && job.state === 'ready' && isDeepStrictEqual(job.request.round, round)) {
          latest = entry.finished;
          proof = { frame: job.request.frame, values: job.request.values, imageHash: job.imageHash, imageUrl: job.imageUrl };
        }
      }
      return proof;
    },

    frameJob(id: string) {
      const entry = entries.get(id);
      if (!entry) throw new Error('This checked frame expired. Request the frame again.');
      if (entry.job.state === 'ready') remember(entry);
      return entry.job;
    },
  };
}

export const tuningFrameJobs = createTuningFrameJobs();
