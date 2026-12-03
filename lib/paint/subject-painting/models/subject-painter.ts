// subject-painter.ts: what the built-in techniques' painters share: the paint-key builder every mark is addressed by, and
// the context a painter paints from (the subject, its options, keys under its id). A painter is internal to its technique;
// work/ paints a medium of its own as a techniqueDraw, with these same keys.

import type { LayerNode } from '#lib/paint/document/models/painting-document.ts';
import { recordPaintingLayerOrigin } from '#lib/paint/document/models/painting-layer-origin.ts';
import type { SubjectArea, Visible } from '#lib/paint/subject/models/subject-geometry.ts';
import { isSubjectIdText, type SubjectId } from '#lib/paint/subject/models/subject-id.ts';
import { subjectMaterialOf, subjectRefKey, type PaintableRef, type Subject, type SubjectFeature, type SubjectMaterial, type SubjectPart, type SubjectRef } from '#lib/paint/subject/models/subject.ts';

// ---- keys ------------------------------------------------------------------------------------------------------------

declare const subjectPaintKeyBrand: unique symbol;
/** A document key (and seed) built from semantic ids, so it survives hidden parts and reordering. */
export type SubjectPaintKey = string & { readonly [subjectPaintKeyBrand]: true };

/** One step of a key: an operation name (kebab-case, as `local-wash`) or a ref, which prints as `part:belly`. */
export type SubjectKeySegment = string | SubjectRef;

/**
 * The one key builder: `<subject>.<segment>.<segment>…`, as `frog.local-wash.material:skin`. Keys are document keys and
 * seeds both, so equal segments repaint equal marks. Never number contours or pieces; name the operation instead.
 */
export function subjectPaintKey(subject: SubjectId, segments: readonly SubjectKeySegment[]): SubjectPaintKey {
  const text = segments.map((segment) => {
    if (typeof segment !== 'string') return subjectRefKey(segment);
    if (!isSubjectIdText(segment)) throw new Error(`subject painting: key segment '${segment}' isn't kebab-case; name the operation, as 'local-wash'`);
    return segment;
  });
  // SAFETY: every segment is kebab-case or a ref of checked ids, so the key holds no '/', '|', whitespace or leading '#'.
  return [subject, ...text].join('.') as SubjectPaintKey;
}

// ---- painting --------------------------------------------------------------------------------------------------------

/** A part as a painter paints it: shown, so its geometry is at hand. */
export type VisibleSubjectPart = SubjectPart & { readonly visibility: Visible<SubjectArea> };
/** A feature as a painter paints it: shown, its geometry typed by its kind. */
export type VisibleSubjectFeature = { [K in SubjectFeature['kind']]: Extract<SubjectFeature, { kind: K }> & {
  readonly visibility: Extract<Extract<SubjectFeature, { kind: K }>['visibility'], { kind: 'visible' }>;
} }[SubjectFeature['kind']];

/** What a painter reads: the subject, narrowed to its evidence; its options; subjectPaintKey under the subject's id. */
export type SubjectPainterContext<S extends Subject, O> = {
  readonly subject: S;
  readonly options: O;
  readonly paintKey: (...segments: readonly SubjectKeySegment[]) => SubjectPaintKey;
};

/** The context to paint `subject` with `options` from. */
export const subjectPainterContext = <S extends Subject, O>(subject: S, options: O): SubjectPainterContext<S, O> =>
  ({ subject, options, paintKey: (...segments) => subjectPaintKey(subject.id, segments) });

/** The parts that show, in declaration order. */
export const visibleSubjectParts = (subject: Subject): VisibleSubjectPart[] =>
  [...subject.parts.values()].filter((part): part is VisibleSubjectPart => part.visibility.kind === 'visible');

/** The features that show, in declaration order. */
export const visibleSubjectFeatures = (subject: Subject): VisibleSubjectFeature[] =>
  [...subject.features.values()].filter((feature): feature is VisibleSubjectFeature => feature.visibility.kind === 'visible');

/** The material `target` is painted in: its own, a feature's else its part's. Retint a part by giving it a material of its own. */
export function subjectPaintMaterial(subject: Subject, target: PaintableRef): SubjectMaterial {
  const found = target.kind === 'part' ? subject.parts.get(target.id) : subject.features.get(target.id);
  if (!found) throw new Error(`subject '${subject.id}' has no ${subjectRefKey(target)}`);
  return subjectMaterialOf(subject, found);
}

/** Throws every problem with a painter's options at once, `painter` naming whose. */
export function requireSubjectPainterOptions(painter: string, problems: readonly string[]): void {
  if (problems.length) throw new Error(`${painter} options: ${problems.join('; ')}`);
}

/** `layers` as painter `painter` hands them back, each recorded so `studio paint check` names it behind a problem. */
export function subjectPainterLayers(painter: string, subject: Subject, layers: LayerNode[]): LayerNode[] {
  recordPaintingLayerOrigin(layers, { maker: `subject '${subject.id}', ${painter} painter`, targets: [], fix: `change the ${painter} draw's params, or give a part a material of its own` });
  return layers;
}
