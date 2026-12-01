// subject-paint-plan.ts: what the subject painters plan alike before they lay paint. Parts are washed together by
// material, keyed by it, so a part given a material of its own splits off without reseeding the rest. Eyes and
// cheeks are found by the tags a subject gives them.

import type { Footprint, Region } from '#lib/paint/document/models/painting-document.ts';
import type { StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import { subjectAreaBox, type SubjectArea } from '#lib/paint/subject/models/subject-geometry.ts';
import { subjectAreasUnion } from '#lib/paint/subject/models/subject-area-union.ts';
import { hasSubjectTag, SUBJECT_WELL_KNOWN_TAGS } from '#lib/paint/subject/models/subject-tags.ts';
import type { PaintableRef, Subject, SubjectFeature, SubjectHex, SubjectMaterial } from '#lib/paint/subject/models/subject.ts';
import { subjectAreaRegion } from '../subject-document-geometry.ts';
import { subjectPaintMaterial, visibleSubjectFeatures, visibleSubjectParts, type SubjectKeySegment, type VisibleSubjectFeature, type VisibleSubjectPart } from '../subject-painter.ts';
import { subjectHexLuminance } from './subject-paint-colour.ts';

/**
 * Whether the painter draws `feature` as an eye, with a pupil and glint of its own making: a region tagged `eye` on a
 * part with no `pupil` region, as a primitive figure's eyeball is. A designed eye (the clapper's) is painted as regions.
 */
export function isSubjectPainterEye(subject: Subject, feature: SubjectFeature): boolean {
  if (!hasSubjectTag(feature, SUBJECT_WELL_KNOWN_TAGS.eye)) return false;
  return feature.kind === 'landmark'
    || (feature.kind === 'region' && ![...subject.features.values()].some((other) => other.kind === 'region' && other.owner === feature.owner && hasSubjectTag(other, SUBJECT_WELL_KNOWN_TAGS.pupil)));
}

/** Parts a pass washes as one: those of one material, named in keys and seeds by it. */
export type SubjectPaintGroup = {
  readonly material: SubjectMaterial;
  readonly segments: readonly SubjectKeySegment[];
  readonly parts: readonly [VisibleSubjectPart, ...VisibleSubjectPart[]];
  /** The parts' union, never empty: a group whose parts enclose nothing on the union's grid isn't planned. */
  readonly area: SubjectArea;
};

/** The visible parts `include` keeps, grouped by material in declaration order. */
export function planSubjectPaintGroups(subject: Subject, include: (part: VisibleSubjectPart) => boolean = () => true): SubjectPaintGroup[] {
  const parts = visibleSubjectParts(subject).filter(include);
  return [...subject.materials.values()].flatMap((material): SubjectPaintGroup[] => {
    const own = parts.filter((part) => part.material === material.id);
    if (!own.length) return [];
    const [first, ...rest] = own.map(({ visibility }) => visibility.geometry);
    const union = subjectAreasUnion([first, ...rest]);
    // SAFETY: own is non-empty, checked above.
    return union.kind === 'hidden' ? [] : [{ material, segments: [material.ref], parts: own as [VisibleSubjectPart, ...VisibleSubjectPart[]], area: union.geometry }];
  });
}

/** The subject's size on the page: its silhouette's height in px, what a painter scales its brushes and marks by. */
export function subjectUnitPx(subject: Subject): number {
  if (subject.silhouette.kind === 'hidden') return 0;
  const box = subjectAreaBox(subject.silhouette.geometry);
  return box.y1 - box.y0;
}

/** An eye to paint: where it is, its iris's region and radius, and the colour its own material gives its iris. */
export type SubjectEyeSpot = {
  readonly ref: PaintableRef;
  readonly centre: StampPoint;
  readonly radiusPx: number;
  readonly region: Region;
  readonly iris?: SubjectHex;
};

/** An eye drawn at a landmark, which has no size of its own: its radius as a share of the subject's height. */
const LANDMARK_EYE_SHARE = 0.03;

/** The eyes a painter draws: parts tagged `eye` and isSubjectPainterEye's features. A region's or part's iris is its colour. */
export function subjectEyeSpots(subject: Subject): SubjectEyeSpot[] {
  const ofArea = (ref: PaintableRef, area: SubjectArea): SubjectEyeSpot => {
    const box = subjectAreaBox(area);
    const centre = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
    return { ref, centre, radiusPx: Math.min(box.x1 - box.x0, box.y1 - box.y0) / 2, region: subjectAreaRegion(area), iris: subjectPaintMaterial(subject, ref).localColor };
  };
  const parts = visibleSubjectParts(subject).filter((part) => hasSubjectTag(part, SUBJECT_WELL_KNOWN_TAGS.eye)).map((part) => ofArea(part.ref, part.visibility.geometry));
  const radiusPx = LANDMARK_EYE_SHARE * subjectUnitPx(subject);
  const features = visibleSubjectFeatures(subject).filter((feature) => isSubjectPainterEye(subject, feature)).flatMap((feature): SubjectEyeSpot[] => {
    if (feature.kind === 'region') return [ofArea(feature.ref, feature.visibility.geometry)];
    if (feature.kind !== 'landmark') return [];
    const { at } = feature.visibility.geometry;
    return [{ ref: feature.ref, centre: at, radiusPx, region: { kind: 'ellipse', center: at, radiusX: radiusPx, radiusY: radiusPx * 1.08 } }];
  });
  return [...parts, ...features];
}

/** The visible landmarks tagged `cheek`. */
export const subjectCheekSpots = (subject: Subject) =>
  visibleSubjectFeatures(subject).flatMap((feature) => (feature.kind === 'landmark' && hasSubjectTag(feature, SUBJECT_WELL_KNOWN_TAGS.cheek) ? [{ ref: feature.ref, at: feature.visibility.geometry.at }] : []));

/** A pupil's ellipse in an eye, a little below and right of its centre, and the glint high on its left. */
export function subjectEyeMarks({ centre, radiusPx }: SubjectEyeSpot, pupilShare: number, glintShare: number): { pupil: Region; glint: Region } {
  return {
    pupil: { kind: 'ellipse', center: { x: centre.x + 0.08 * radiusPx, y: centre.y + 0.06 * radiusPx }, radiusX: pupilShare * radiusPx, radiusY: (pupilShare + 0.06) * radiusPx },
    glint: { kind: 'ellipse', center: { x: centre.x - 0.3 * radiusPx, y: centre.y - 0.32 * radiusPx }, radiusX: glintShare * radiusPx, radiusY: (glintShare - 0.02) * radiusPx },
  };
}

/**
 * What a group's paint keeps clear, so each feature lands on paper rather than over a colour it can't hide: an eye
 * always, and with `lights` any region lighter than the group.
 */
export function subjectGroupFeatureReserves(subject: Subject, group: SubjectPaintGroup, which: 'eyes' | 'lights'): Footprint[] {
  const owners = new Set<string>(group.parts.map(({ id }) => id));
  const groupLuminance = subjectHexLuminance(group.material.localColor);
  return visibleSubjectFeatures(subject).flatMap((feature): Footprint[] => {
    if (feature.kind !== 'region' || !owners.has(feature.owner)) return [];
    const lighter = which === 'lights' && feature.material !== undefined && subjectHexLuminance(subjectPaintMaterial(subject, feature.ref).localColor) > groupLuminance + 0.05;
    return hasSubjectTag(feature, SUBJECT_WELL_KNOWN_TAGS.eye) || lighter ? [{ kind: 'region', region: subjectAreaRegion(feature.visibility.geometry) }] : [];
  });
}

type RegionFeature = Extract<VisibleSubjectFeature, { kind: 'region' }>;

/** The visible region features painted as regions, in declaration order: every one but an eye the painter draws itself. */
export const subjectPaintedRegions = (subject: Subject): RegionFeature[] =>
  visibleSubjectFeatures(subject).filter((feature): feature is RegionFeature => feature.kind === 'region' && !isSubjectPainterEye(subject, feature));

/** What `feature`'s paint keeps clear: every later region on its part at least as light (a glint in a pupil). */
export function subjectLaterLighterRegions(subject: Subject, feature: RegionFeature): Footprint[] {
  const luminance = subjectHexLuminance(subjectPaintMaterial(subject, feature.ref).localColor);
  const declared = [...subject.features.values()];
  const later = declared.slice(declared.findIndex(({ id }) => id === feature.id) + 1).filter((other): other is RegionFeature =>
    other.kind === 'region' && other.visibility.kind === 'visible' && other.owner === feature.owner && !isSubjectPainterEye(subject, other)
    && subjectHexLuminance(subjectPaintMaterial(subject, other.ref).localColor) >= luminance - 0.02);
  return later.map(({ visibility }): Footprint => ({ kind: 'region', region: subjectAreaRegion(visibility.geometry) }));
}
