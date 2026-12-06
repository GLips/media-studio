// cue-character.ts: what a character declares it can be told to do. A score's cues are typed from this, so a pose,
// slider or move the character doesn't have fails the typecheck before anything renders. A character only has the
// controls it was built with: an imported robot without brow shapes has no brow slider, and none is pretended.

import type { CueNumberPath, CuePatch, CuePath, CueState } from './cue-state.ts';

/** A named number control: `path` in the state, and the range a cue may set it within. */
export type CueSlider<S> = { readonly path: CueNumberPath<S>; readonly min: number; readonly max: number; readonly angular?: true };

/**
 * A reusable recipe. `writes` claims its controls. `build` compiles the moves once from
 * `entry`, the state as the move began. A cue can align on a `markers` moment (the snap's `hit`). Without `seconds` it
 * plays until a cue ends it.
 */
export type CueMove<S extends CueState> = {
  readonly writes: readonly CuePath<S>[];
  /** What `end: { return }` hands back, all of `writes` unless given: a clip's weights, never its playhead. */
  readonly returns?: readonly CuePath<S>[];
  readonly markers?: { readonly [name: string]: number };
  readonly seconds?: number;
  /** `fps` is the score's frame rate, for a move that steps by drawings (a glove's breakdown cels). */
  readonly build: (entry: S, fps: number) => (seconds: number) => CuePatch<S>;
};

/**
 * One value of a choice: a patch the move reaches, or a move that starts on the row and holds where it ends,
 * reading the state it begins from (a glove change choosing its breakdown cels from the hand it leaves).
 */
export type CueChoiceValue<S extends CueState> = CuePatch<S> | CueMove<S>;

/** A control a row sets by name (`set: { gloveLeft: 'open' }`), each name a value: a gaze target, a glove drawing. */
export type CueChoice<S extends CueState> = { readonly [value: string]: CueChoiceValue<S> };

/** Whether a choice's value is a move: a patch is plain data, so only a move holds a function. */
export const isCueChoiceMove = <V extends object>(value: V): value is Extract<V, { readonly build: unknown }> =>
  'build' in value && typeof value.build === 'function';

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
  /** Named-value controls a row's `set` takes beside the sliders, a name each (CueChoice). */
  readonly choices?: { readonly [name: string]: CueChoice<S> };
  readonly moves: { readonly [name: string]: CueMove<S> };
  /** Its exposure sheet's columns. A control no column claims is drawn with the look, every drawing of it. */
  readonly columns?: { readonly [name: string]: CueColumn<S> };
};

/** A character: its state's starting value, and what it declares. */
export type CueCharacter<S extends CueState = CueState, D extends CueCharacterDeclaration<S> = CueCharacterDeclaration<S>> = D & { readonly initial: S };

/**
 * Declares a character from its starting state and what it can be told: `poses` and `expressions` are named patches
 * over the state, `sliders` name single number controls, `choices` controls set by name (CueChoice), `moves` are
 * performances (CueMove), `columns` its exposure sheet (CueColumn). A slider and a choice share `set`, so no name is both.
 */
export function defineCueCharacter<S extends CueState, const D extends CueCharacterDeclaration<S>>(initial: S, declaration: D): CueCharacter<S, D> {
  const both = Object.keys(declaration.choices ?? {}).filter((name) => Object.hasOwn(declaration.sliders, name));
  if (both.length) throw new Error(`cue character: ${both.join(', ')} is both a slider and a choice, and a row's set can name only one`);
  return { ...declaration, initial };
}

/**
 * Any character, whatever its state: what a score's cast is constrained by. A recipe's `build` takes `never` here
 * because a character's own sample takes its own state, which only its own compile hands it.
 */
export type AnyCueCharacter = {
  readonly initial: CueState;
  readonly poses: { readonly [name: string]: CuePatch<CueState> };
  readonly expressions: { readonly [name: string]: CuePatch<CueState> };
  readonly sliders: { readonly [name: string]: { readonly path: string; readonly min: number; readonly max: number; readonly angular?: true } };
  readonly moves: {
    readonly [name: string]: {
      readonly writes: readonly string[];
      readonly returns?: readonly string[];
      readonly markers?: { readonly [name: string]: number };
      readonly seconds?: number;
      readonly build: (entry: never, fps: number) => (seconds: number) => CuePatch<CueState>;
    };
  };
  readonly choices?: { readonly [name: string]: { readonly [value: string]: CuePatch<CueState> | AnyCueCharacter['moves'][string] } };
  readonly columns?: {
    readonly [name: string]: { readonly writes: readonly string[]; readonly on: CueExposure; readonly overlap?: number; readonly root?: true };
  };
};

/** The state type a character holds. */
export type CueCharacterState<C> = C extends { initial: infer S extends CueState } ? S : never;
