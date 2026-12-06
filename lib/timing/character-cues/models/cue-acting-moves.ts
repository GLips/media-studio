// cue-acting-moves.ts: anticipation, settle and the moving hold, as moves any character declares from its own poses.
// Each travels from the state it begins in (its entry) toward a target patch, so one declaration serves whichever key
// it follows. Numbers and tuples are mixed past the target or short of the entry; a string or boolean switches only
// as the move reaches its target.

import { performance } from '#lib/platform/tuning/models/move.ts';
import { perceptualSpring } from '#lib/picture/motion/models/motion.ts';
import type { CueMove } from './cue-character.ts';
import { cuePatchLeafPaths, mixCuePatch, type CuePatch, type CuePath, type CueState } from './cue-state.ts';

const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function travelMove<S extends CueState, const K extends { readonly [name: string]: number } = Record<never, number>>(
  target: CuePatch<S>, seconds: number, progress: (s: number) => number, markers?: K,
): CueMove<S> & { readonly markers: K } {
  if (!(seconds > 0 && Number.isFinite(seconds))) throw new Error(`cue move: its length must be positive seconds, not ${seconds}`);
  // SAFETY: each path names a leaf the target patch of S sets, so it is one of S's paths.
  const writes = cuePatchLeafPaths(target) as CuePath<S>[];
  // SAFETY: mixCuePatch keeps the target patch's own shape, a patch of S.
  const build = (entry: S) => (s: number) => mixCuePatch(entry, target, progress(s), s >= seconds) as CuePatch<S>;
  // SAFETY: a move built without markers takes K's default, no names, so no score can align on one it lacks.
  return { writes, seconds, build, markers: markers ?? ({} as K) };
}

/**
 * An anticipation: over `windup` seconds the character pulls `amount` of the way back from `target` (away from where
 * it is going), then strikes into it over `strike`. Its `hit` marker is the landing, for a cue to align on.
 */
export function cueAnticipationMove<S extends CueState>(target: CuePatch<S>, { windup, strike, amount = 0.25 }: { readonly windup: number; readonly strike: number; readonly amount?: number }): CueMove<S> & { readonly markers: { readonly hit: number } } {
  if (!(windup > 0 && strike > 0)) throw new Error(`cue anticipation: windup and strike must be positive seconds, not ${windup} and ${strike}`);
  const progress = performance(0, [{ id: 'pull', at: 0, duration: windup, to: -amount, ease: inOut },
    { at: { move: 'pull', edge: 'end' }, duration: strike, to: 1, ease: inOut }]);
  return travelMove(target, windup + strike, progress, { hit: windup + strike });
}

/**
 * A settle: the character springs into `target`, overshooting by `bounce` (0 none, toward 1 springy) and settling over
 * about `seconds`. Its `land` marker is where it first reaches the target.
 */
export function cueSettleMove<S extends CueState>(target: CuePatch<S>, { seconds, bounce = 0.3 }: { readonly seconds: number; readonly bounce?: number }): CueMove<S> & { readonly markers: { readonly land: number } } {
  const spring = perceptualSpring(seconds, bounce);
  return travelMove(target, spring.settled, performance(0, [{ at: 0, duration: spring.settled, to: 1, ease: p => spring(p * spring.settled) }]), { land: spring.arrival });
}

/**
 * A moving hold: through a held key the character keeps drifting `amount` of the way toward `drift` (a variant of the
 * key, a little further on) over `seconds`, easing in and out, so the hold reads alive rather than frozen.
 */
export function cueMovingHoldMove<S extends CueState>(drift: CuePatch<S>, { seconds, amount = 1 }: { readonly seconds: number; readonly amount?: number }): CueMove<S> {
  return travelMove(drift, seconds, performance(0, [{ at: 0, duration: seconds, to: amount, ease: inOut }]));
}
