// acting-marks.ts: what a draft's three.js stage reports of the actors it drew, frame by frame, for a playblast's
// strip: which drawing each actor shows, the score rows behind it, any pose the plausibility check failed, and where
// its tracked parts and its bounds land in the picture. The page logs each frame's marks on the render-page wire
// (render-page-log.ts) behind ACTING_MARKS_PREFIX; Node reads them back with actingMarksOf. Pure, for both sides.

/** Marks a console line as a frame's acting marks: JSON of the ActingFrameMarks one stage drew follows. */
export const ACTING_MARKS_PREFIX = '[studio acting] ';

/**
 * A check on an actor's pose that it failed (`error`) or only strained (`warn`, an in-between past a limit a key may
 * not pass): the tracked `part` it names (a limb's end), and what it found, for the strip.
 */
export type ActingFailure = { readonly part: string; readonly text: string; readonly severity?: 'error' | 'warn' };

/**
 * What a scene says of one actor it draws (markActingActor): its name, the identity of the drawing it shows (frames
 * sharing it show one exposure), the score rows supplying it by column (`gaze: row 4, look-lens`), and its failures.
 */
export type ActingActorMark = {
  readonly actor: string;
  readonly exposure: string;
  readonly rows?: Readonly<Record<string, string>>;
  readonly failures?: readonly ActingFailure[];
};

/** A point in the video's pixels. */
export type ActingPoint = readonly [number, number];

/**
 * One actor in one frame: its mark, each tracked part's place and its bounds, in the video's pixels. `stage` names
 * the stage that drew it, so a crossfade's two stages showing one actor are two takes.
 */
export type ActingFrameMark = ActingActorMark & {
  readonly stage: string;
  readonly frame: number;
  readonly parts: Readonly<Record<string, ActingPoint>>;
  readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
};

/** The marks console line `text` carries, or null for any other line. */
export function actingMarksOf(text: string): ActingFrameMark[] | null {
  if (!text.startsWith(ACTING_MARKS_PREFIX)) return null;
  // SAFETY: only a draft's ThreeStage logs behind this prefix, JSON of the ActingFrameMarks it read.
  return JSON.parse(text.slice(ACTING_MARKS_PREFIX.length)) as ActingFrameMark[];
}
