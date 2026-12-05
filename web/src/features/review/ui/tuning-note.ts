import type { ReviewMark, ReviewThreadKind } from '#lib/output/review/models/review-threads.ts';
import type { TuningNoteContext, TuningPoint } from '#lib/platform/tuning/models/tuning.ts';

export type TuningViewerNote = { point?: TuningPoint; context: TuningNoteContext; takeLabel?: string };
export type TuningComment = TuningViewerNote & { kind: ReviewThreadKind; text: string; marks: readonly ReviewMark[]; image?: Uint8Array };
/** capture reads the pane that was pinned, with the draft's final marks. A DOM draft can have no frame grab. */
export type TuningNoteDraft = {
  note: TuningViewerNote;
  capture?: (marks: readonly ReviewMark[]) => Promise<Uint8Array | undefined>;
  post: (comment: TuningComment) => Promise<void>;
};
