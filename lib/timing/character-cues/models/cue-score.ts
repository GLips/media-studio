// cue-score.ts: a character directed by one flat score. Each row lands at a storyboard moment and sets things about the
// character there: a pose, an expression, sliders, a move, its place and squash, the camera, its look and palette.
// Read as an exposure sheet, each row is a cell in the columns its character declares (CueColumn), held until the
// next; a breakdown row is a passing pose placed between two keys.
// The score compiles into one track per control (cue-tracks.ts); sampling them at a scene time gives a plain-data
// frame, a pure function of that time alone, so frames draw in any order and in parallel tabs.

import type { LookCatalog, LookPaletteOf } from '#lib/paint/techniques/models/look-catalog.ts';
import type { CueBlend } from './cue-blend.ts';
import type { AnyCueCharacter, CueCharacterState, CueExposure } from './cue-character.ts';
import type { CuePatch, CuePath, CueState } from './cue-state.ts';
import type { CueTime } from './cue-time.ts';

export type CueVector = readonly [number, number, number];

/** How a move ends: `'hold'` keeps its last values; `{ return }` blends back to what it started from. */
export type CueMoveEnd = 'hold' | { readonly return: CueBlend };

type Moves<C> = C extends { moves: infer M } ? M : never;
type Choices<C> = C extends { choices?: infer H } ? NonNullable<H> : never;

/** A row's `set`: each slider to a number in its range, each choice to one of its value names, over the row's own pose. */
export type CueRowSet<C extends AnyCueCharacter> =
  & { readonly [K in keyof C['sliders']]?: number }
  & { readonly [K in keyof Choices<C>]?: keyof Choices<C>[K] & string };
type MarkerOf<M> = M extends { markers: infer K } ? keyof K & string : never;

/**
 * A move played from a cue. `align` names one of its markers to land on the cue's time (the snap's `hit` on the beat);
 * without it the move starts there. `rate` plays it faster (2) or slower (0.5). `until` ends an open move.
 */
export type CueMoveCall<C, Cue extends string> = {
  [M in keyof Moves<C> & string]: {
    readonly name: M;
    readonly align?: MarkerOf<Moves<C>[M]>;
    readonly rate?: number;
    readonly end?: CueMoveEnd;
    readonly until?: CueTime<Cue>;
  };
}[keyof Moves<C> & string];

/** A look, with its palette or its default; or a new palette for the look already showing, named with it. */
export type CuePaintCommand<L extends LookCatalog> =
  | { readonly look?: never; readonly palette?: never }
  | { [K in keyof L & string]: { readonly look: K; readonly palette?: LookPaletteOf<L, K> } }[keyof L & string]
  | { readonly look?: never; readonly palette: { [K in keyof L & string]: { readonly look: K; readonly name: LookPaletteOf<L, K> } }[keyof L & string] };

/** What a key row sets, beside its time. */
type CueRowSets<C extends AnyCueCharacter, L extends LookCatalog, Camera extends CueState, Cue extends string> = {
  readonly pose?: keyof C['poses'] & string;
  readonly expression?: keyof C['expressions'] & string;
  readonly set?: CueRowSet<C>;
  readonly move?: CueMoveCall<C, Cue>;
  /** Where the whole character stands, in scene units. */
  readonly position?: CueVector;
  /** Whole-body squash at constant volume about its feet: under 1 squashes, over 1 stretches. */
  readonly squash?: number;
  readonly camera?: CuePatch<Camera>;
} & CuePaintCommand<L>;

/** How a row's cells are exposed: `on` overrides its columns' exposure until their next cell; `overlap: false` kills their overlap. */
type CueRowExposure = { readonly on?: CueExposure; readonly overlap?: false };

/**
 * A key: when (`at`), how its controls travel there (`by`, a cut unless given), and what it sets. Looks and palettes
 * always cut; a move's controls start at once and `by` blends its entrance.
 */
export type CueKeyRow<C extends AnyCueCharacter, L extends LookCatalog, Camera extends CueState, Cue extends string> = {
  readonly at: CueTime<Cue>;
  readonly by?: CueBlend;
  readonly breakdown?: never;
} & CueRowExposure & CueRowSets<C, L, Camera, Cue>;

/**
 * A breakdown: a named passing pose between the pose keys listed nearest before and after it, `bias` of the way from
 * the first (half unless given), so it keeps its place when either moves. Its `drag` parts skip it and hold the
 * earlier key until the next one takes them.
 */
export type CueBreakdownRow<C extends AnyCueCharacter> = {
  readonly breakdown: keyof C['poses'] & string;
  readonly bias?: number;
  readonly drag?: readonly CuePath<CueCharacterState<C>>[];
  readonly by?: CueBlend;
  readonly at?: never;
} & CueRowExposure & { readonly [K in keyof CueRowSets<C, LookCatalog, CueState, string>]?: never };

/** One row of a score, or one cell of its exposure sheet: a key, or a breakdown between two. */
export type CueRow<C extends AnyCueCharacter, L extends LookCatalog, Camera extends CueState, Cue extends string> =
  | CueKeyRow<C, L, Camera, Cue>
  | CueBreakdownRow<C>;

/** What a score directs: a character, the looks it can be drawn in, and the camera's controls, if the shot has any. */
export type CueCast<C extends AnyCueCharacter, L extends LookCatalog, Camera extends CueState> = {
  readonly character: C;
  readonly looks: L;
  readonly camera: Camera;
};

/** One frame of a performance, all plain data. */
export type CueFrame<C extends AnyCueCharacter, L extends LookCatalog, Camera extends CueState> = {
  /** The scene time sampled: the frame's own, never a shutter exposure's. */
  readonly t: number;
  /** The character's controls, each sampled at its column's drawing within the look's (`drawingTime`). */
  readonly character: CueCharacterState<C>;
  /** Whole-body squash and where it stands, sampled with the root column's drawing, so a held foot stays planted. */
  readonly squash: number;
  readonly position: CueVector;
  /** The camera, live at the exposure sampled (`t` unless given), so a held drawing's camera never steps. */
  readonly camera: Camera;
  /** Which drawing of the current look this is, from 0 at its cut: a seed for boil. */
  readonly drawing: number;
  /** When this drawing was taken: the exposure for a live look, the drawing's start for a held one. */
  readonly drawingTime: number;
  /** By the character's column: what its drawing shows, for a review naming what supplied each part of the pose. */
  readonly columns: Readonly<Record<string, CueColumnCell>>;
} & CueLookShowing<L>;

/**
 * The row starting this exposure (one-based, null before its first cell) and its drawing time identify a column's
 * drawing. An in-between is still blending or playing a move. A held or landed key is graded at full severity.
 */
export type CueColumnCell = { readonly rowNumber: number | null; readonly drawingTime: number; readonly rowTime?: number | null; readonly inBetween?: boolean };

/** The look showing and its palette, paired, so a renderer reads the palette as its own look's. */
export type CueLookShowing<L extends LookCatalog> = { [K in keyof L & string]: { readonly look: K; readonly palette: LookPaletteOf<L, K> } }[keyof L & string];
