// subject-paint-kit.ts: the small pieces every subject painter builds its layers from: a keyed layer of one wash, and
// option checks that name what's wrong.

import type { Application, DirectApplication, LayerNode } from '#lib/paint/document/models/painting-document.ts';
import type { SubjectPaintKey } from '../subject-painter.ts';
import { SUBJECT_LIGHT_TREATMENTS, type SubjectLightTreatment } from './subject-light-zones.ts';

export const clampSubjectPaint = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Hermite ease of `t` clamped to 0..1: flat at both ends, as a taper or a fade wants. */
export const subjectSmoothStep = (t: number) => {
  const k = clampSubjectPaint(t, 0, 1);
  return k * k * (3 - 2 * k);
};

/** A layer of one wash in its sheet's wet history, keyed `key` and `key.wash`. */
export const wetSubjectLayer = (key: SubjectPaintKey, applications: readonly Application[]): LayerNode => ({ key, washes: [{ key: `${key}.wash`, applications }] });

/** A layer of one wash laid by the dry law, keyed `key` and `key.wash`. */
export const directSubjectLayer = (key: SubjectPaintKey, applications: readonly DirectApplication[]): LayerNode =>
  ({ key, washes: [{ key: `${key}.wash`, wetHistory: false, applications }] });

/** A problem when option `name`'s `value` lies outside `lo..hi`. */
export const subjectOptionRangeProblems = (name: string, value: number, lo: number, hi: number): string[] =>
  (value >= lo && value <= hi ? [] : [`${name} is ${value}, outside ${lo}..${hi}`]);

/** A problem when option `name` isn't a `#rrggbb` colour. */
export const subjectOptionHexProblems = (name: string, value: string): string[] => (/^#[0-9a-f]{6}$/i.test(value) ? [] : [`${name} '${value}' isn't a #rrggbb colour`]);

export const subjectLightOptionProblems = (light: SubjectLightTreatment): string[] =>
  (SUBJECT_LIGHT_TREATMENTS.includes(light) ? [] : [`light '${light}' isn't one of ${SUBJECT_LIGHT_TREATMENTS.join(', ')}`]);
