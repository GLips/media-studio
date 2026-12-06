import type { TuningJson } from './tuning.ts';

/** Historical cubic values in saved review rounds. Handles can extend beyond the visible response. */
type TuningCurveValue = 'original' | { x1: number; y1: number; x2: number; y2: number };

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Original preserves the piece's authored ease; cubic x handles are ordered and y may overshoot. */
export function isTuningCurve(value: TuningJson): value is TuningCurveValue {
  if (value === 'original') return true;
  if (!value || typeof value !== 'object' || !('x1' in value && 'x2' in value && 'y1' in value && 'y2' in value)) return false;
  const { x1, x2, y1, y2 } = value;
  return Object.keys(value).length === 4 && finite(x1) && finite(x2) && finite(y1) && finite(y2) && 0 <= x1 && x1 <= x2 && x2 <= 1;
}

const coordinate = (t: number, first: number, second: number) => {
  const s = 1 - t;
  return 3 * s * s * t * first + 3 * s * t * t * second + t * t * t;
};

/** Progress at normalized time x. Bisection also works at a flat endpoint where a derivative-based inversion stalls. */
export function tuningCurveAt(curve: TuningCurveValue, x: number, original: (x: number) => number): number {
  const progress = Math.min(1, Math.max(0, x));
  if (curve === 'original') return original(progress);
  if (progress === 0 || progress === 1) return progress;
  let left = 0, right = 1;
  for (let i = 0; i < 40; i++) {
    const middle = (left + right) / 2;
    if (coordinate(middle, curve.x1, curve.x2) < progress) left = middle;
    else right = middle;
  }
  return coordinate((left + right) / 2, curve.y1, curve.y2);
}
