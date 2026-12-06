// Painting reads at a shutter moment, which carries both the sampled second and the displayed frame.
import type { PaintMoment } from '#lib/paint/painting/models/stamp-paint-frame-state.ts';

/** A constant, a performance in seconds, or a procedural base that also needs the exposure frame. */
export type PresentationValue<T> = T | ((moment: PaintMoment) => T);

const variesInTime = <T,>(value: PresentationValue<T>): value is (moment: PaintMoment) => T => typeof value === 'function';

/** Read a paint input on its exposure clock. */
export const presentationValueAt = <T,>(value: PresentationValue<T>, moment: PaintMoment): T => variesInTime(value) ? value(moment) : value;

type Numbers = number | readonly Numbers[] | { readonly [field: string]: Numbers | undefined };
const isArray = (value: Numbers): value is readonly Numbers[] => Array.isArray(value);

function mixNumbers(from: Numbers, to: Numbers, progress: number): Numbers {
  if (typeof from === 'number' && typeof to === 'number') return from + (to - from) * progress;
  if (isArray(from) && isArray(to) && from.length === to.length) return from.map((value, i) => mixNumbers(value, to[i], progress));
  if (typeof from === 'object' && typeof to === 'object' && !isArray(from) && !isArray(to)) {
    const fields = Object.keys(from);
    if (fields.length === Object.keys(to).length && fields.every(field => from[field] !== undefined && to[field] !== undefined)) {
      return Object.fromEntries(fields.map(field => [field, mixNumbers(from[field]!, to[field]!, progress)]));
    }
  }
  throw new RangeError('A painted pose must keep the same numeric fields throughout a move');
}

/** Mix two numeric paint poses with the same fields, including nested pin positions and camera coordinates. */
export function mixPaintNumbers<T extends Numbers>(from: T, to: T, progress: number): T {
  // SAFETY: mixNumbers preserves the number, tuple, or object layout of both inputs.
  return mixNumbers(from, to, progress) as T;
}
