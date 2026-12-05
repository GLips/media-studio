/** Map an event's position in a phrase (0–1) to time across it (0–1). Projects can supply their own shape. */
export type RhythmPacing = 'even' | 'accelerate' | 'stutter' | ((position: number) => number);

const shapes = {
  even: (t: number) => t,
  accelerate: (t: number) => 1 - (1 - t) ** 2,
  stutter: (t: number) => t < 0.5 ? t * 1.6 : 0.8 + (t - 0.5) * 0.4,
};

/** Place count distinct attacks across [from, end), with a final interval leading into the next cut.
 * Use the same returned frames for animation and sound. A dense phrase saturates at one attack per frame. */
export function rhythmFrames({ from, end, count, shape }: { from: number; end: number; count: number; shape: RhythmPacing }): number[] {
  if (![from, end, count].every(Number.isSafeInteger) || end < from || count < 0) throw new Error('A rhythm needs a forward frame span and a nonnegative whole event count');
  const length = Math.min(count, end - from);
  const position = typeof shape === 'function' ? shape : shapes[shape];
  let previous = from - 1, previousPosition = 0;
  return Array.from({ length }, (_, index) => {
    const p = position(index / length);
    if (!Number.isFinite(p) || p < previousPosition || p > 1) throw new Error('Rhythm positions must run forward within 0–1');
    previousPosition = p;
    const requested = from + Math.round((end - from) * p);
    previous = Math.max(previous + 1, Math.min(end - length + index, requested));
    return previous;
  });
}
