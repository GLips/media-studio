import { backOutEase, motionCurves, powerOutEase } from '#lib/picture/motion/models/motion.ts';
import { stampPaintFieldEnds, type StampSeededPaintField } from '#lib/paint/painting/models/stamp-paint-field.ts';
import { STAMP_REVEAL_PROFILE_SAMPLES, type StampReveal, type StampRevealProfile, type StampRevealStroke } from '#lib/paint/painting/models/stamp-reveal.ts';

/** A brush front's spatial profile, stored as data for the paint solver. */
export type RevealProfile = 'linear' | 'in' | 'out' | 'inOut' | { readonly in: number } | { readonly out: number } | { readonly inOut: number } | { readonly back: number };

/** Why a brush front cannot take this profile. */
export function paintingRevealProfileProblem(profile: RevealProfile): string | null {
  if (typeof profile === 'string') return null;
  if ('back' in profile) return Number.isFinite(profile.back) && profile.back >= 0 ? null : `the profile overshoots by ${profile.back}, not a finite nonnegative amount`;
  const [power] = Object.values(profile);
  return Number.isFinite(power) && power > 0 ? null : `the profile needs a positive finite power, got ${power}`;
}

function revealProfileEase(profile: RevealProfile): (share: number) => number {
  if (typeof profile === 'string') {
    return { linear: motionCurves.linear, in: motionCurves.quadratic.exit, out: motionCurves.quadratic.entrance, inOut: motionCurves.quadratic.standard }[profile];
  }
  if ('back' in profile) return backOutEase(profile.back);
  if ('in' in profile) return share => share ** profile.in;
  if ('out' in profile) return powerOutEase(profile.out);
  return share => share < 0.5 ? (2 * share) ** profile.inOut / 2 : 1 - (2 - 2 * share) ** profile.inOut / 2;
}

/** A reveal as a document says it (painting-document.ts' Reveal): the engine's, a field's profile a curve. */
export type PaintingReveal =
  | { readonly kind: 'strokes'; readonly strokes: readonly StampRevealStroke[]; readonly softS?: number }
  | {
    readonly kind: 'field'; readonly base: StampSeededPaintField<number>; readonly delay?: StampSeededPaintField<number>; readonly profile?: RevealProfile;
    readonly softS?: number;
  };

/** Steps a curve is read at to find when its front first reaches each sample: fine enough to follow a ring. */
const CURVE_STEPS = 1024;

/**
 * `profile` sampled as the engine reads it, for a base whose first value comes first in time (`forward`) or last. A
 * curve overshooting reaches a texel the first time its front does, so the front never takes paint back.
 */
function paintingRevealProfileSamples(profile: RevealProfile, forward: boolean): StampRevealProfile {
  const ease = revealProfileEase(profile), curve = Array.from({ length: CURVE_STEPS + 1 }, (_, k) => ease(k / CURVE_STEPS));
  // The share of its time at which the front first comes `way` of its way.
  const reached = (way: number) => {
    const k = curve.findIndex((share) => share >= way);
    if (k <= 0) return k === 0 ? 0 : 1;
    return (k - 1 + (way - curve[k - 1]) / (curve[k] - curve[k - 1])) / CURVE_STEPS;
  };
  const last = STAMP_REVEAL_PROFILE_SAMPLES - 1;
  return Array.from({ length: STAMP_REVEAL_PROFILE_SAMPLES }, (_, i) => (forward ? reached(i / last) : 1 - reached(1 - i / last)));
}

const stampReveals = new WeakMap<PaintingReveal, StampReveal>();

/**
 * `reveal` as the engine reads it, a field's profile sampled in the order its base's values run. Made once a reveal,
 * so the engine's key for it is too. Everything reading a document's reveal reads it through here.
 */
export function paintingStampReveal(reveal: PaintingReveal): StampReveal {
  if (reveal.kind === 'strokes') return reveal;
  const known = stampReveals.get(reveal);
  if (known) return known;
  const { profile, ...field } = reveal, { first, second } = stampPaintFieldEnds(reveal.base);
  const made: StampReveal = profile === undefined ? field : { ...field, profile: paintingRevealProfileSamples(profile, first <= second) };
  stampReveals.set(reveal, made);
  return made;
}
