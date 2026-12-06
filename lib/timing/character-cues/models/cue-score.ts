import type { LookCatalog, LookPaletteOf } from '#lib/paint/techniques/models/look-catalog.ts';
import type { AngleMove, Move, MoveTime } from '#lib/platform/tuning/models/move.ts';
import type { AnyCueCharacter, CueCharacterState, CueExposure } from './cue-character.ts';
import type { CuePatch, CueState } from './cue-state.ts';

export type CueVector = readonly [number, number, number];

/** How a move ends: `'hold'` keeps its last values; `{ return }` blends back to what it started from. */
export type CueMoveEnd = 'hold' | { readonly return: number };

type Moves<C> = C extends { moves: infer M } ? M : never;
type Choices<C> = C extends { choices?: infer H } ? NonNullable<H> : never;

/** A row's `set`: each slider to a number in its range, each choice to one of its value names, over the row's own pose. */
export type CueRowSet<C extends AnyCueCharacter> =
  & { readonly [K in keyof C['sliders']]?: C['sliders'][K] extends { readonly angular: true } ? AngleMove['to'] : number }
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
    readonly until?: CharacterTime<Cue>;
  };
}[keyof Moves<C> & string];

/** A look, with its palette or its default; or a new palette for the look already showing, named with it. */
export type CuePaintCommand<L extends LookCatalog> =
  | { readonly look?: never; readonly palette?: never }
  | { [K in keyof L & string]: { readonly look: K; readonly palette?: LookPaletteOf<L, K> } }[keyof L & string]
  | { readonly look?: never; readonly palette: { [K in keyof L & string]: { readonly look: K; readonly name: LookPaletteOf<L, K> } }[keyof L & string] };

/** What a key row sets, beside its time. */
type CharacterGoal<C extends AnyCueCharacter, L extends LookCatalog, Camera extends CueState, Cue extends string> = {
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

type CharacterTime<Cue extends string> = Exclude<MoveTime, { cue: string }> | { readonly cue: Cue; readonly offset?: number };

/** A move on the scene's local frame clock. Its goal selects controls on this character.
 * The exposure sheet may hold a cel for several frames or delay a part's drawing. */
export type CharacterMove<C extends AnyCueCharacter, L extends LookCatalog, Camera extends CueState, Cue extends string> =
  Pick<Move<number>, 'id' | 'duration' | 'ease'> & {
    readonly at: CharacterTime<Cue>;
    readonly to: CharacterGoal<C, L, Camera, Cue>;
    readonly on?: CueExposure;
    readonly overlap?: false;
  };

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
