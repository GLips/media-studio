import type { ReactNode } from 'react';
import type { ResolvedTuning, Tuning, TuningPoint, TuningReview, TuningRoundView, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { TuningPane } from './tuning-compare-pane.tsx';
import type { TuningContextLane } from './tuning-lane-clock.ts';
import type { TuningNoteDraft, TuningViewerNote } from './tuning-note.ts';
import type { TuningNoteToRead } from './tuning-note-recall.tsx';

export type Evidence = { values: TuningValues; frame: number; imageHash: string; imageUrl: string };
export type TuningViewerFrame<P> = TuningPane & { resolved: ResolvedTuning<P>; frame: number; playing: boolean; muted: boolean };
export type TuningViewerProps<P> = {
  tuning: Tuning<P>;
  initial: TuningRoundView;
  review: TuningReview;
  initialFrame?: number;
  inspectionFrame?: (candidate: ResolvedTuning<P>) => number;
  sourceSize: { width: number; height: number };
  names?: Readonly<Record<string, string>>;
  renderPicture: (frame: TuningViewerFrame<P>) => ReactNode;
  /** Provide a frozen tile for a custom picture host. The ordinary video route uses a Remotion thumbnail. */
  renderThumbnail?: (frame: TuningViewerFrame<P>) => ReactNode;
  displayedFrame?: (side: TuningPane['side']) => number | undefined;
  onNote(note: TuningViewerNote, capture: TuningNoteDraft['capture'], accept: (view: TuningRoundView) => void): void;
  /** Freeze the native picture at pin time. Final marks are composed when the note is posted. */
  capturePicture?: (frame: TuningViewerFrame<P>, point?: TuningPoint) => TuningNoteDraft['capture'];
  unavailableTracks?: readonly string[];
  lastChecked?: Evidence;
  /** The stage supplies its drawing layer and pins above the target hit surface. */
  renderMarks?(frame: TuningViewerFrame<P>, selectControl: (id: string) => void): ReactNode;
  noteComposer?: ReactNode;
  noteToRead?: TuningNoteToRead;
  suspended?: boolean;
  formatStrip?: ReactNode;
  /** Bands on the candidate clock, sharing its gutter, zoom and horizontal pan. */
  contextLanes?: (candidate:ResolvedTuning<P>) => readonly TuningContextLane[];
};
