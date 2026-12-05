import { REVIEW_ID_BYTES, reviewIdOfBytes } from '#lib/output/review/models/review-threads.ts';
import type { TuningChange, TuningReview, TuningRoundView, TuningWrite } from '#lib/platform/tuning/models/tuning.ts';

type WriteState = { view: TuningRoundView; status: 'idle' | 'saving' | 'saved' | 'failed' | 'conflict'; message?: string };
type Pending = { op: TuningWrite; done: () => void; reject: (error: Error) => void };

/** Keep rapid landings in order. A network retry uses the same operation ID and revision. */
export class TuningWrites {
  private readonly listeners = new Set<() => void>();
  private readonly queue: Pending[] = [];
  private running = false;
  private state: WriteState;
  private readonly review: TuningReview;
  constructor(review: TuningReview, view: TuningRoundView) {
    this.review = review;
    this.state = { view, status: 'idle' };
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  snapshot = () => this.state;
  private publish(state: WriteState) {
    this.state = state;
    this.listeners.forEach((fn) => fn());
  }

  /** An atomic thread.add also advances the revision used by the next landing. */
  acceptNote = (view: TuningRoundView) => {
    if (view.current.revision >= this.state.view.current.revision) this.publish({ view, status: 'saved' });
  };

  write = (change: TuningChange): Promise<void> => {
    const { round, revision } = this.state.view.current;
    return new Promise((done, reject) => {
      this.queue.push({
        op: {
          round,
          expectedRevision: revision,
          operationId: reviewIdOfBytes(crypto.getRandomValues(new Uint8Array(REVIEW_ID_BYTES))),
          change,
        },
        done,
        reject,
      });
      if (this.state.status !== 'failed') void this.drain();
    });
  };
  retry = () => {
    void this.drain();
  };

  private async drain() {
    if (this.running || !this.queue.length) return;
    this.running = true;
    this.publish({ view: this.state.view, status: 'saving' });
    try {
      while (this.queue.length) {
        const item = this.queue[0];
        // Each operation needs the revision acknowledged by its predecessor.
        // oxlint-disable-next-line no-await-in-loop
        const result = await this.review.write(item.op);
        if (result.result === 'conflict') {
          const sourceChanged = result.view.current.round.epoch !== item.op.round.epoch;
          const message = sourceChanged ? 'The source changed. Reload to review its current controls.' : 'Current changed in another review.';
          for (const pending of this.queue.splice(0)) pending.reject(new Error(message));
          this.publish({ view: sourceChanged ? this.state.view : result.view, status: 'conflict', message });
          return;
        }
        this.queue.shift();
        item.done();
        if (this.queue[0]) this.queue[0].op.expectedRevision = result.view.current.revision;
        this.publish({ view: result.view, status: this.queue.length ? 'saving' : 'saved' });
      }
    } catch (error) {
      this.publish({ view: this.state.view, status: 'failed', message: error instanceof Error ? error.message : String(error) });
    } finally {
      this.running = false;
    }
  }
}
