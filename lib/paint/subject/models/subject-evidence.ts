// subject-evidence.ts: what a projection measured about the subject's surface and light, each in one validated
// bundle. Evidence is not treatment: a normal field or a light direction says what is there, and a painter decides
// whether that becomes a soft gradation or a cel band.
//
// One convention throughout, so no reader guesses: view space with x right on the page, y down the page and z toward
// the viewer; normals and light directions are unit vectors in it.

import type { StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import { subjectError, type SubjectDiagnostic } from './subject-diagnostic.ts';

/** A direction or normal in the evidence's convention: x right, y down the page, z toward the viewer. */
export type SubjectVector3 = { readonly x: number; readonly y: number; readonly z: number };

/** The one coordinate convention evidence is written in, named so an adapter states it rather than assumes it. */
export type SubjectEvidenceConvention = 'view-x-right-y-down-z-toward-viewer';

/** Samples at cell corners from (x0, y0), `cell` document px apart, `columns` × `rows`, row by row. */
export type SubjectSampleLayout = { readonly x0: number; readonly y0: number; readonly cell: number; readonly columns: number; readonly rows: number };

/** A material point. Compare rest coordinates only within the same subject, part, piece and side. */
export type SubjectSurfaceAddress = {
  readonly subject: string;
  readonly part: string;
  readonly piece: string;
  readonly side: 1 | -1;
  readonly rest: readonly [number, number, number];
  /** Fixed extent of the piece in its rest units, for scale-independent material sampling. */
  readonly extent: number;
  /** The producer's intrinsic coordinates, e.g. a triangle offset and two barycentric weights. */
  readonly coordinates: readonly number[];
};

export type SubjectSurfaceProjection = StampPoint & { readonly depth: number; readonly facing: number };

/**
 * A producer opts in on SurfaceEvidence. Pick the frontmost material at subpixel page XY. Project saved addresses
 * even behind occluders, in evidence depth units, facing positive toward the eye. Return undefined for bare paper
 * or incompatible geometry. Keep piece IDs stable across poses. Address every covered reference pixel: looks
 * stroke only addresses.
 */
export type SubjectSurfaceProjector = {
  /** Mesh paths whose addresses require the same object instance across poses. */
  readonly diagnostics?: readonly SubjectDiagnostic[];
  readonly addressAt: (page: StampPoint) => SubjectSurfaceAddress | undefined;
  /** Optional for authored paths on a designated part. Pick its nearest surface under the page point even
   * when another part covers it. Without this operation only visible contacts can be bound at birth.
   */
  readonly addressOnPart?: (page: StampPoint, part: string) => SubjectSurfaceAddress | undefined;
  readonly project: (address: SubjectSurfaceAddress) => SubjectSurfaceProjection | undefined;
  /**
   * Optional: every addressable piece's rest triangles, the same in every pose, for work cut once on the model rather
   * than on a drawing (techniqueSurfacePaneCut). A piece whose addresses aren't its vertices' rest positions is left out.
   */
  readonly restSurface?: () => readonly SubjectRestPiece[];
};

/**
 * A piece at rest: `positions` three per vertex in the space its addresses' `rest` is in, `corners` three vertex
 * indices per triangle. Triangle `t`'s corner offset, `3t`, is the first of an address's `coordinates`.
 */
export type SubjectRestPiece = { readonly part: string; readonly piece: string; readonly positions: Float32Array; readonly corners: Uint32Array };

/**
 * The visible surface, sampled. `coverage`: signed, positive inside the silhouette, about px from its edge. `normals`:
 * three per sample, unit length wherever coverage is positive (interpolated normals are renormalised before they get
 * here). `depth`: distance from the eye along the view, in px, finite wherever coverage is positive.
 */
export type SurfaceEvidence = {
  readonly projector?: SubjectSurfaceProjector;
  readonly convention: SubjectEvidenceConvention;
  readonly layout: SubjectSampleLayout;
  readonly coverage: Float32Array;
  readonly normals: Float32Array;
  readonly depth: Float32Array;
  /** The index, in the subject's parts, of the part seen there, -1 where none is. */
  readonly part: Int16Array;
  /**
   * Three per sample: the point seen there as it lies on the subject at rest, before any pose, skin or morph, so a
   * mark laid at it stays on the surface as the subject moves. Its space is the part's own (see each producer), so
   * compare positions only within one part. Meaningless where `part` is -1.
   */
  readonly restPosition: Float32Array;
};

/** A light: the unit direction toward it, and its strength against the key's 1. */
export type SubjectLight = { readonly direction: SubjectVector3; readonly intensity: number };

/**
 * The light the subject was seen under. `terminator`: the cosine to the key below which the design reads as shade,
 * when the subject's own look authors one (a toon's threshold); a painter picks its own otherwise.
 */
export type IlluminationEvidence = {
  readonly convention: SubjectEvidenceConvention;
  readonly key: SubjectLight;
  readonly fills: readonly SubjectLight[];
  readonly terminator?: number;
};

/** The evidence bundles a painter can require: `surface` (normals, depth, coverage) and `illumination` (its lights). */
export type SubjectEvidenceKind = 'surface' | 'illumination';

/** How far from 1 a unit vector's length may stray: float32 round-off, not an unnormalised interpolation. */
const UNIT_TOLERANCE = 1e-3;

const isUnit = (x: number, y: number, z: number) => Math.abs(Math.hypot(x, y, z) - 1) <= UNIT_TOLERANCE;

/** Problems with `surface` against itself, and its part ids against the `partCount` parts its subject declares. */
export function surfaceEvidenceProblems(surface: SurfaceEvidence, partCount: number, address: string): SubjectDiagnostic[] {
  const { layout, coverage, normals, depth, part, restPosition } = surface;
  const counts = [layout.columns, layout.rows];
  if (!counts.every((n) => Number.isInteger(n) && n > 0) || !(layout.cell > 0) || !Number.isFinite(layout.x0) || !Number.isFinite(layout.y0)) {
    return [subjectError('invalid-evidence', `${address}.layout`, 'a sample layout needs whole positive columns and rows, a cell above 0 and a finite origin', 'rebuild the layout from the projection\'s grid')];
  }
  const size = layout.columns * layout.rows;
  const lengths: [string, Float32Array | Int16Array, number][] = [['coverage', coverage, size], ['normals', normals, 3 * size], ['depth', depth, size], ['part', part, size], ['restPosition', restPosition, 3 * size]];
  const wrong = lengths.filter(([, values, expected]) => values.length !== expected);
  if (wrong.length) {
    return wrong.map(([name, values, expected]) => subjectError('invalid-evidence', `${address}.${name}`, `${name} holds ${values.length} values; the layout needs ${expected}`, 'sample every field on the one layout'));
  }
  const isBad = (at: number) => !Number.isFinite(coverage[at])
    || (coverage[at] > 0 && (!isUnit(normals[3 * at], normals[3 * at + 1], normals[3 * at + 2]) || !Number.isFinite(depth[at])))
    || (part[at] >= 0 && !(Number.isFinite(restPosition[3 * at]) && Number.isFinite(restPosition[3 * at + 1]) && Number.isFinite(restPosition[3 * at + 2])));
  let firstBad = -1, badCount = 0, strayPart = -1;
  for (let at = 0; at < size; at++) {
    if (strayPart < 0 && (part[at] < -1 || part[at] >= partCount)) strayPart = at;
    if (!isBad(at)) continue;
    badCount++;
    if (firstBad < 0) firstBad = at;
  }
  return [
    ...(badCount ? [subjectError('invalid-evidence', `${address}.normals`, `${badCount} covered samples (first at ${firstBad}) have a non-unit normal, or a non-finite depth, coverage or rest position`, 'renormalise interpolated normals, and write depth wherever coverage is positive and a rest position wherever a part shows')] : []),
    ...(strayPart >= 0 ? [subjectError('invalid-evidence', `${address}.part`, `sample ${strayPart} names part ${part[strayPart]}; the subject has ${partCount}`, 'index the parts in the order the subject declares them, -1 for none')] : []),
  ];
}

export function illuminationEvidenceProblems(illumination: IlluminationEvidence, address: string): SubjectDiagnostic[] {
  const problems: SubjectDiagnostic[] = [];
  const lights: [string, SubjectLight][] = [['key', illumination.key], ...illumination.fills.map((light, i): [string, SubjectLight] => [`fills[${i}]`, light])];
  for (const [name, { direction: d, intensity }] of lights) {
    if (!isUnit(d.x, d.y, d.z)) problems.push(subjectError('invalid-evidence', `${address}.${name}.direction`, 'a light direction is a unit vector toward the light', 'normalise it'));
    if (!(intensity > 0) || !Number.isFinite(intensity)) problems.push(subjectError('invalid-evidence', `${address}.${name}.intensity`, 'a light\'s intensity is finite and above 0', 'drop the light, or give it a strength'));
  }
  const { terminator } = illumination;
  if (terminator !== undefined && !(terminator >= -1 && terminator <= 1)) {
    problems.push(subjectError('invalid-evidence', `${address}.terminator`, 'a terminator is a cosine, -1..1', 'give the look\'s threshold as a cosine to the key'));
  }
  return problems;
}

/** The key light's direction on the page (y down), unit length; undefined when it points straight along the view. */
export function subjectKeyPageDirection(illumination: IlluminationEvidence): { x: number; y: number } | undefined {
  const { x, y } = illumination.key.direction, length = Math.hypot(x, y);
  return length > UNIT_TOLERANCE ? { x: x / length, y: y / length } : undefined;
}
