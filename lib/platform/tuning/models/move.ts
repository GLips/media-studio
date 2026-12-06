import { resolveMoveTimes, type MoveTime, type Timed } from './move-time.ts';
export { resolveMoveTimes, type MoveTime } from './move-time.ts';

/** A goal on the same clock as its cue. A goal function sees the resolved value at entry. */
export type Move<T> = {
  readonly id?: string;
  readonly at: MoveTime;
  readonly duration: number;
  readonly to: T | ((entry: T) => T);
  readonly ease?: (progress: number) => number;
};
/** An unwrapped rotation with a direction or a literal displacement from the entry angle. */
export type AngleMove = Move<number> & { readonly to: (entry: number) => number };
const directionalGoal = Symbol('one-way goal');
type Ease = (fraction: number) => number;
const directedCurves = new WeakMap<Ease, Ease>();

// A directional stop also applies between exposures. Bake a monotone envelope so an overshooting
// ease cannot reverse the turn and seeking frames in a different order gives the same result.
function directionalEase(curve: Ease): Ease {
  const cached = directedCurves.get(curve);
  if (cached) return cached;
  const steps = 256, values = new Float64Array(steps + 1);
  for (let i = 1; i < steps; i++) {
    const v = curve(i / steps);
    if (!Number.isFinite(v)) throw new RangeError('A directed move needs a finite easing curve');
    values[i] = Math.min(1, Math.max(values[i - 1], v));
  }
  values[steps] = 1;
  const sample = (u: number) => {
    const position = u * steps, i = Math.min(steps - 1, Math.floor(position));
    return values[i] + (values[i + 1] - values[i]) * (position - i);
  };
  directedCurves.set(curve, sample);
  return sample;
}

type Mix<T> = (entry: T, goal: T, progress: number) => T;
export type Performance<T> = ((time: number | {readonly at: number}) => T) & { readonly moves: readonly Timed<Move<T>>[] };

function read<T>(source: T | ((time: number) => T), time: number): T {
  // SAFETY: function inputs are samplers. Values in a performance are poses, never functions.
  return typeof source === 'function' ? (source as (time: number) => T)(time) : source;
}

function arrival<T>(move: Move<T>, entry: T) {
  // SAFETY: a function in the goal slot computes a pose from its entry pose.
  return typeof move.to === 'function' ? (move.to as (value: T) => T)(entry) : move.to;
}

/** Compile once per take. Moves interrupt in time order, with declaration order breaking ties.
 * Seeking an exposure never depends on which exposure was drawn last. A moving base is sampled
 * up to the first move. Each goal holds until the next move. Supply a mixer for a custom pose.
 */
export function performance(base: number | ((time: number) => number), moves: readonly Move<number>[]): Performance<number>;
export function performance<T>(base: T | ((time: number) => T), moves: readonly Move<T>[], mix: Mix<T>): Performance<T>;
export function performance<T>(base: T | ((time: number) => T), moves: readonly Move<T>[], mix?: Mix<T>): Performance<T> {
  const ordered = resolveMoveTimes(moves).toSorted((a, b) => a.at - b.at);
  function between(entry: T, goal: T, share: number) {
    if (mix) return mix(entry, goal, share);
    if (typeof entry !== 'number' || typeof goal !== 'number') throw new TypeError('Supply a mixer for this pose');
    // SAFETY: the overload without a mixer has numeric values.
    return (entry + (goal - entry) * share) as T;
  }
  type Segment = { at: number; end: number; sample: (time: number) => T };
  const segments: Segment[] = [];
  for (const move of ordered) {
    const { at, duration } = move, end = at + duration;
    const holdsDirection = typeof move.to === 'function' && directionalGoal in move.to;
    const ease = move.ease && holdsDirection ? directionalEase(move.ease) : move.ease;
    const prior = segments.at(-1);
    const entry = prior ? prior.sample(at) : read(base, at);
    const goal = arrival(move, entry);
    const interrupted = prior && prior.at < at && at < prior.end ? prior : undefined;
    // Measure the left derivative once at compilation. A ratio expresses incoming speed
    // in units of this move's own distance per duration, on either a frame or seconds clock.
    const dt = interrupted ? Math.min(at - interrupted.at, (interrupted.end - interrupted.at) * 1e-6) : 0;
    const before = interrupted && dt > 0 ? interrupted.sample(at - dt) : entry;
    let velocityRatio: number | undefined;
    if (typeof before === 'number' && typeof entry === 'number' && typeof goal === 'number' && dt > 0 && goal !== entry) {
      velocityRatio = (entry - before) / dt * duration / (goal - entry);
      if (holdsDirection) velocityRatio = Math.max(0, velocityRatio);
    }
    function sampleSegment(time: number): T {
      if (time >= end) return goal;
      if (time <= at || (entry === goal && holdsDirection)) return entry;
      const u = (time - at) / duration;
      if (!interrupted) return between(entry, goal, ease ? ease(u) : u);
      // Ramp in the new easing with zero initial slope. Carry the earlier motion
      // independently, so changing speed at an interruption is continuous.
      const ramp = u * u * (2 - u);
      const shaped = ease ? ease(ramp) : ramp;
      if (velocityRatio !== undefined) {
        const carried = velocityRatio * u;
        const share = shaped + (1 - shaped) * carried / (1 + Math.abs(carried) * (carried < 0 ? 8 : 1));
        return between(entry, goal, share);
      }
      return between(interrupted.sample(time), goal, shaped);
    }
    segments.push({ at, end, sample: sampleSegment });
  }
  function sample(moment: number | {readonly at: number}) {
    const time = typeof moment === 'number' ? moment : moment.at;
    if (!Number.isFinite(time)) throw new RangeError('A performance needs a finite time');
    let low = 0, high = segments.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (segments[mid].at <= time) low = mid + 1;
      else high = mid;
    }
    return low ? segments[low - 1].sample(time) : read(base, time);
  }
  return Object.assign(sample, { moves: ordered });
}

/** Approach a target in one direction, spending at most maxTravel. Passing it earlier makes this move hold. */
export function toward(target: number, direction: 'increasing' | 'decreasing', maxTravel = Infinity) {
  if (!Number.isFinite(target) || !(maxTravel >= 0)) throw new RangeError('Invalid directional goal');
  const sign = direction === 'increasing' ? 1 : -1;
  const approach = (entry: number) => entry + sign * Math.min(maxTravel, Math.max(0, sign * (target - entry)));
  return Object.assign(approach, { [directionalGoal]: true });
}

/** A literal displacement in the property's units. Angles remain unwrapped, including full revolutions. */
export function by(distance: number) {
  if (!Number.isFinite(distance)) throw new RangeError('A move needs a finite displacement');
  return (entry: number) => entry + distance;
}
