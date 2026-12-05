import { responseCurveAt, type TuningResponseCurve } from '#lib/platform/tuning/models/response-curve.ts';
import type { TuningPoint } from '#lib/platform/tuning/models/tuning.ts';

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

/** Keep neighboring knots ordered. The endpoints can move through the full displacement range. */
export function moveResponsePoint(curve: TuningResponseCurve, index: number, at: TuningPoint) {
  const { points } = curve;
  const before = points[index - 1], after = points[index + 1];
  let x = points[index].x;
  if (before && after) {
    const inset = Math.min(.00001, x - before.x, after.x - x);
    x = clamp(at.x, before.x + inset, after.x - inset);
  }
  const y = clamp(at.y, 0, 1);
  if (points[index].x === x && points[index].y === y) return curve;
  return { ...curve, points: points.with(index, { x, y }) };
}

/** The keyboard add action splits the longest unbroken interval at its current height. */
export function nextResponsePoint(curve: TuningResponseCurve): TuningPoint {
  const { points } = curve;
  let widest = 0, x = .5;
  for (let i = 1; i < points.length; i++) {
    const width = points[i].x - points[i - 1].x;
    if (width > widest) { x = points[i - 1].x + width / 2; widest = width; }
  }
  return { x, y: responseCurveAt(curve, x) };
}

export function addResponsePoint(curve: TuningResponseCurve, at: TuningPoint) {
  const x = clamp(at.x, 0, 1), y = clamp(at.y, 0, 1);
  const index = curve.points.findIndex(point => point.x >= x);
  if (curve.points[index].x === x) return { curve: moveResponsePoint(curve, index, { x, y }), index };
  return { curve: { ...curve, points: curve.points.toSpliced(index, 0, { x, y }) }, index };
}
