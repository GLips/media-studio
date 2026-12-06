import { defineTuningKnob } from './tuning-knobs.ts';
import type { TuningEditor, TuningJson, TuningKnob, TuningPoint } from './tuning.ts';

/** Optional dy/dx at the knot. A newly drawn or moved knot takes its tangent from the adjoining segments. */
type ResponsePoint = TuningPoint & { slope?: number };
/** Ordered normalized time and displacement. Other fields belong to the piece and survive point edits. */
export type TuningResponseCurve = { readonly points: readonly ResponsePoint[]; readonly [key: string]: TuningJson };

const inRange = (value: TuningJson): value is number => typeof value === 'number' && value >= 0 && value <= 1;

/** Require an unambiguous displacement at every time, including both endpoints. */
export function isResponseCurve(value: TuningJson): value is TuningResponseCurve {
  if (!value || typeof value !== 'object' || !('points' in value) || !Array.isArray(value.points)) return false;
  const points: readonly TuningJson[] = value.points;
  let previous = -1;
  return points.length >= 2 && points.every((point, index) => {
    if (!point || typeof point !== 'object' || !('x' in point && 'y' in point)) return false;
    if ('slope' in point && (typeof point.slope !== 'number' || !Number.isFinite(point.slope))) return false;
    const { x, y } = point;
    if (!inRange(x) || !inRange(y) || x <= previous || (index === 0 && x !== 0)) return false;
    previous = x;
    return true;
  }) && previous === 1;
}

// The weighted harmonic mean of the secants preserves monotonicity on unevenly spaced intervals.
// Scale slopes to the interval before interpolation, including for nearly coincident knots.
function tangent(points: readonly ResponsePoint[], i: number, width: number) {
  const here = points[i], left = points[i - 1], right = points[i + 1];
  const rise = left ? here.y - left.y : right.y - here.y;
  const next = right ? right.y - here.y : rise;
  const sign = Math.sign(rise);
  if (sign !== Math.sign(next) || sign === 0) return 0;
  const h0 = left ? here.x - left.x : width, h1 = right ? right.x - here.x : width;
  if (here.slope !== undefined) {
    return sign * Math.max(0, Math.min(sign * here.slope * width, 3 * Math.abs(rise) * (width / h0), 3 * Math.abs(next) * (width / h1)));
  }
  if (!left || !right) return rise;
  const weight = (2 * h1 + h0) / (3 * (h0 + h1));
  return 1 / (weight * (h0 / width) / rise + (1 - weight) * (h1 / width) / next);
}

/** Sample the drawn response with a shape-preserving cubic through its points.
 * Use the result as the displacement or drive of the actual rig. */
export function responseCurveAt({ points }: TuningResponseCurve, progress: number): number {
  if (progress <= 0) return points[0].y;
  const right = points.findIndex(point => point.x >= progress);
  if (right < 0) return points[points.length - 1].y;
  const a = points[right - 1], b = points[right];
  if (progress === b.x) return b.y;
  const h = b.x - a.x, t = (progress - a.x) / h, s = 1 - t;
  return s * s * ((1 + 2 * t) * a.y + t * tangent(points, right - 1, h))
    + t * t * ((3 - 2 * t) * b.y - s * tangent(points, right, h));
}

type Options = Pick<TuningKnob<TuningResponseCurve>, 'initial' | 'label'> &
  Partial<Pick<TuningKnob<TuningResponseCurve>, 'description' | 'placements' | 'unit' | 'live'>> & {
    accepts?: (curve: TuningResponseCurve) => boolean;
    sample?: TuningEditor<TuningResponseCurve>['response'];
    carry?: TuningEditor<TuningResponseCurve>['carry'];
  };

/** Draw normalized displacement over an authored span. Bind that span in placements for scrubbing.
 * Supply sample to overlay the resulting physical motion, accepts to check project-specific fields,
 * and carry to translate saved settings whose value or unit changed. */
export function responseCurveKnob(id: string, options: Options): TuningKnob<TuningResponseCurve> {
  return defineTuningKnob<TuningResponseCurve>(id, options, { view: 'response', response: options.sample, carry: options.carry,
    extremes: [0, 1].map(y => Object.assign({}, options.initial, { points: [{ x: 0, y }, { x: 1, y }] })),
    validate: (value): value is TuningResponseCurve => isResponseCurve(value) && (options.accepts?.(value) ?? true),
  });
}
