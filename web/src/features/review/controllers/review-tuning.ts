import type { TuningReview } from '#lib/platform/tuning/models/tuning.ts';
import type { ReviewTuningNote } from '#lib/output/review/models/review-tuning.ts';
import { readFn, writeFn, addNoteFn } from './review-tuning-requests.ts';

/** Landings and the ordinary thread.add composer share the round's revision and idempotent save convention. */
export const reviewTuning: Pick<TuningReview, 'read' | 'write'> & { addNote(note: ReviewTuningNote): ReturnType<TuningReview['write']> } = {
  read: round => readFn({ data: round }),
  write: op => writeFn({ data: op }),
  addNote: note => addNoteFn({ data: note }),
};
