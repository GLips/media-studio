import type { ReactNode } from 'react';
import type { ResolvedTuning, Tuning, TuningPoint, TuningReview, TuningRoundView, TuningTrack, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { ReviewFile } from '#lib/output/review/models/review-threads.ts';
import type { TuningPane } from './tuning-compare-pane.tsx';
import type { TuningNoteDraft, TuningViewerNote } from './tuning-note.ts';
import type { TuningNoteToRead } from './tuning-note-recall.tsx';

export type Evidence = { values: TuningValues; frame: number; imageHash: string; imageUrl: string };
export type TuningViewerFrame<P> = TuningPane & { resolved: ResolvedTuning<P>; frame: number; playing: boolean; muted: boolean; playbackRate?: number;
  /** A single live draft runs on its media clock, including audio buffering and the native loop. */
  playback?: { started: number; from: number; range?: { from: number; end: number } };
};
export type TuningStageTake<P> = { values?: TuningValues; resolved: ResolvedTuning<P>; offset: number; audible: boolean; side: TuningPane['side'] };
export type TuningStage<P> = {
  selection?: string; screen: boolean; take: TuningStageTake<P>; peer?: TuningStageTake<P>;
  frame: number; fps: number; frames: number; rate: number; muted: boolean;
  playback?: { started: number; from: number; range?: { from: number; end: number }; loop: boolean };
};
export type TuningViewerProps<P> = {
  tuning: Tuning<P>;
  initial: TuningRoundView;
  review: TuningReview;
  initialFrame?: number;
  inspectionFrame?: (candidate: ResolvedTuning<P>) => number;
  sourceSize: { width: number; height: number };
  names?: Readonly<Record<string, string>>;
  renderPicture: (frame: TuningViewerFrame<P>) => ReactNode;
  renderStage?: (stage: TuningStage<P>) => ReactNode;
  /** Provide a frozen tile for a custom picture host. The ordinary video route uses a Remotion thumbnail. */
  renderThumbnail?: (frame: TuningViewerFrame<P>) => ReactNode;
  readPlayback?: () => { frame: number; playing: boolean } | undefined;
  displayedFrame?: (side: TuningPane['side']) => number | undefined;
  onNote(note: TuningViewerNote, capture: TuningNoteDraft['capture'], accept: (view: TuningRoundView) => void): void;
  /** Freeze the native picture at pin time. Final marks are composed when the note is posted. */
  capturePicture?: (frame: TuningViewerFrame<P>, point?: TuningPoint) => TuningNoteDraft['capture'];
  unavailableTracks?: readonly string[];
  lastChecked?: Evidence;
  /** The stage supplies its drawing layer and pins above the target hit surface. */
  renderMarks?(frame: TuningViewerFrame<P>): ReactNode;
  roundHistory?: { file: ReviewFile; openPin: (id: string) => void };
  noteComposer?: ReactNode;
  noteToRead?: TuningNoteToRead;
  suspended?: boolean;
  formatStrip?: ReactNode;
  /** Bands on the candidate clock, sharing its gutter, zoom and horizontal pan. */
  contextLanes?: (candidate:ResolvedTuning<P>) => readonly TuningTrack[];
};
