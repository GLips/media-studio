// cue-character.ts: what a character declares it can be told to do. A score's cues are typed from this, so a pose,
// slider or move the character doesn't have fails the typecheck before anything renders. A character only has the
// controls it was built with: an imported robot without brow shapes has no brow slider, and none is pretended.

import type { CueNumberPath, CuePatch, CuePath, CueState } from './cue-state.ts';

/** A named number control: `path` in the state, and the range a cue may set it within. */
export type CueSlider<S> = { readonly path: CueNumberPath<S>; readonly min: number; readonly max: number };

/**
 * A ready-made performance. `writes` claims the controls it drives; `sample` gives their values `seconds` in, from
 * `entry`, the state as the move began. A cue can align on a `markers` moment (the snap's `hit`). Without `seconds` it
 * plays until a cue ends it.
 */
export type CueMove<S extends CueState> = {
  readonly writes: readonly CuePath<S>[];
  /** What `end: { return }` hands back, all of `writes` unless given: a clip's weights, never its playhead. */
  readonly returns?: readonly CuePath<S>[];
  readonly markers?: { readonly [name: string]: number };
  readonly seconds?: number;
  readonly sample: (seconds: number, entry: S) => CuePatch<S>;
};

/**
 * How long each drawing of a column is exposed, in video frames: `1` on ones, `2` on twos; `'hold'` takes one
 * drawing per cell, the cell's key as it lands, and keeps it until the next.
 */
export type CueExposure = number | 'hold';

/**
 * An exposure sheet column: the controls it owns (`writes`, the most specific claim winning), drawn `on` its exposure.
 * Each cell (a row writing them) starts a fresh exposure on its own frame. `overlap` lands cells that many drawings
 * late, unless a row says `overlap: false`. The `root` column also carries position and squash.
 */
export type CueColumn<S extends CueState> = {
  readonly writes: readonly CuePath<S>[];
  readonly on: CueExposure;
  readonly overlap?: number;
  readonly root?: true;
};

export type CueCharacterDeclaration<S extends CueState> = {
  readonly poses: { readonly [name: string]: CuePatch<S> };
  readonly expressions: { readonly [name: string]: CuePatch<S> };
  readonly sliders: { readonly [name: string]: CueSlider<S> };
  readonly moves: { readonly [name: string]: CueMove<S> };
  /** Its exposure sheet's columns. A control no column claims is drawn with the look, every drawing of it. */
  readonly columns?: { readonly [name: string]: CueColumn<S> };
};

/** A character: its state's starting value, and what it declares. */
export type CueCharacter<S extends CueState = CueState, D extends CueCharacterDeclaration<S> = CueCharacterDeclaration<S>> = D & { readonly initial: S };

/**
 * Declares a character from its starting state and what it can be told: `poses` and `expressions` are named patches
 * over the state, `sliders` name single number controls, `moves` are performances (CueMove), `columns` its exposure
 * sheet (CueColumn).
 */
export const defineCueCharacter = <S extends CueState, const D extends CueCharacterDeclaration<S>>(initial: S, declaration: D): CueCharacter<S, D> =>
  ({ ...declaration, initial });

/**
 * Any character, whatever its state: what a score's cast is constrained by. A move's `sample` takes `never` here
 * because a character's own sample takes its own state, which only its own compile hands it.
 */
export type AnyCueCharacter = {
  readonly initial: CueState;
  readonly poses: { readonly [name: string]: CuePatch<CueState> };
  readonly expressions: { readonly [name: string]: CuePatch<CueState> };
  readonly sliders: { readonly [name: string]: { readonly path: string; readonly min: number; readonly max: number } };
  readonly moves: {
    readonly [name: string]: {
      readonly writes: readonly string[];
      readonly returns?: readonly string[];
      readonly markers?: { readonly [name: string]: number };
      readonly seconds?: number;
      readonly sample: (seconds: number, entry: never) => CuePatch<CueState>;
    };
  };
  readonly columns?: {
    readonly [name: string]: { readonly writes: readonly string[]; readonly on: CueExposure; readonly overlap?: number; readonly root?: true };
  };
};

/** The state type a character holds. */
export type CueCharacterState<C> = C extends { initial: infer S extends CueState } ? S : never;
