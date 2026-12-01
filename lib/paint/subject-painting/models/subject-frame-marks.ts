// subject-frame-marks.ts: paint anchored to a part: a stroke or a fill drawn in a frame's local square, projected
// through the frame's pose and returned ready to lay, its key, clips and occluding reserves made here. Strokes and
// fills attach the same way, so a draw names the frame, the paint and the edges and adds nothing else.

import type { BrushRef, Clip, DirectApplication, DryPaintCharge, Edge, Footprint, Roughness, Subpath } from '#lib/paint/document/models/painting-document.ts';
import { stampPolygonInside, stampRingsScan, type StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import { findSubjectFrame, type Subject, type SubjectPart } from '#lib/paint/subject/models/subject.ts';
import { subjectFramePoint, type SubjectFrameBasis } from '#lib/paint/subject/models/subject-frame.ts';
import type { SubjectArea, Visibility } from '#lib/paint/subject/models/subject-geometry.ts';
import { seededRandom } from '#lib/picture/motion/models/random.ts';
import { redrawSeed, type RedrawToken } from '#lib/timing/drawings/models/drawing-schedule.ts';
import { subjectAreaRegion } from './subject-document-geometry.ts';
import { subjectPaintKey, type SubjectKeySegment } from './subject-painter.ts';

const square = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }] as const;

/**
 * How paint meets a boundary. `clip` cuts its whole footprint there; `feather` fades it to nothing over `widthPx`
 * inside the line; `overhang` carries it past, fading out `reachPx` beyond (left out: as far as it goes), on any
 * medium: the reach is geometry, not water.
 */
export type SubjectMarkEdge =
  | { readonly kind: 'clip' }
  | { readonly kind: 'feather'; readonly widthPx: number; readonly roughness?: Roughness }
  | { readonly kind: 'overhang'; readonly reachPx?: number; readonly roughness?: Roughness };

/**
 * Paint none of whose path shows on its owner. `drop` lays nothing; `fade` lays it under the same clips, its charge
 * fading as less of it shows (gone where none does), so a mark eases out as its part turns away; `over` paints over
 * whatever hides it, with no outline clip and no occlusion: a gesture line through a hand.
 */
export type SubjectHiddenMark = 'drop' | 'fade' | 'over';

/**
 * The edges at the frame's square and at the owner's visible outline (each `clip` by default), and the `hidden` policy
 * (`drop`). Paint overhanging the outline still stops at parts nearer than its owner; one overhanging the square may
 * be drawn past [-1,1].
 */
export type SubjectFrameMarkOptions = { readonly square?: SubjectMarkEdge; readonly outline?: SubjectMarkEdge; readonly hidden?: SubjectHiddenMark };

/**
 * What anchored paint lays: its `address` on the frame's owner (its key is the subject's and the owner's, then this,
 * so it stays on the part as it turns), the drawing's `token` its random choices are dealt from, and its tip and charge.
 */
export type SubjectFramePaint = { readonly address: readonly SubjectKeySegment[]; readonly token: RedrawToken; readonly brush: BrushRef; readonly diameterPx: number; readonly charge: DryPaintCharge };

type Point = { readonly x: number; readonly y: number };

/** Points each segment of a path is sampled at when measuring what of it shows. */
const SHOWN_SAMPLES = 6;

function areaInside(area: SubjectArea, { x, y }: Point): boolean {
  return area.rings.reduce((inside, ring) => inside !== stampPolygonInside(ring, x, y), false);
}

/** The share of `points` (a path's, or a fill's outline) lying on `visible`: 0 when hidden. */
function shownShare(points: readonly Point[], visible: Visibility<SubjectArea>): number {
  if (visible.kind === 'hidden') return 0;
  const samples = points.length < 2 ? points : points.slice(1).flatMap((b, i) => {
    const a = points[i];
    return Array.from({ length: SHOWN_SAMPLES }, (_, k) => ({ x: a.x + (b.x - a.x) * k / SHOWN_SAMPLES, y: a.y + (b.y - a.y) * k / SHOWN_SAMPLES }));
  }).concat(points.at(-1)!);
  return samples.filter((point) => areaInside(visible.geometry, point)).length / samples.length;
}

/** `edge` as the clip it makes at `region`, or none for an unbounded overhang. */
function edgeClip(region: Clip['region'], edge: SubjectMarkEdge): Clip[] {
  if (edge.kind === 'clip') return [{ region }];
  if (edge.kind === 'feather') return [{ region, edge: { kind: 'feather', widthPx: edge.widthPx, ...(edge.roughness && { roughness: edge.roughness }) } }];
  if (edge.reachPx === undefined) return [];
  const bleed: Edge = { kind: 'bleed', reachPx: edge.reachPx, ...(edge.roughness && { roughness: edge.roughness }) };
  return [{ region, edge: bleed }];
}

/** A part's mean depth over the subject's surface samples, or undefined where the subject has no surface. */
function partDepth(subject: Subject, part: SubjectPart): number | undefined {
  if (!subject.surface || part.visibility.kind === 'hidden') return undefined;
  const { layout, depth, coverage } = subject.surface;
  let sum = 0, count = 0;
  stampRingsScan(part.visibility.geometry.rings, layout, (at) => {
    if (coverage[at] > 0) [sum, count] = [sum + depth[at], count + 1];
  });
  return count ? sum / count : undefined;
}

/** Each subject's nearer-than lists, worked out once: what an overhang from each part must stop at. */
const occludersOf = new WeakMap<Subject, Map<string, Footprint[]>>();

/**
 * The parts an overhang from `owner` must stop at: those nearer the eye than it, by the surface's depth; every other
 * visible part when the subject carries no surface to tell.
 */
function nearerParts(subject: Subject, owner: SubjectPart): Footprint[] {
  const known = occludersOf.get(subject) ?? occludersOf.set(subject, new Map()).get(subject)!;
  const cached = known.get(owner.id);
  if (cached) return cached;
  const own = partDepth(subject, owner);
  const nearer = [...subject.parts.values()].flatMap((part): Footprint[] => {
    if (part.id === owner.id || part.visibility.kind === 'hidden') return [];
    const depth = own === undefined ? undefined : partDepth(subject, part);
    if (depth !== undefined && own !== undefined && depth >= own) return [];
    return [{ kind: 'region', region: subjectAreaRegion(part.visibility.geometry) }];
  });
  known.set(owner.id, nearer);
  return nearer;
}

/**
 * Each frame pose's square, projected once: the compile shares a clip's area between marks by its rings' identity,
 * so a fresh array per mark would make a texture per mark.
 */
const squares = new WeakMap<SubjectFrameBasis, Clip['region']>();
function squareRegion(basis: SubjectFrameBasis): Clip['region'] {
  const known = squares.get(basis);
  if (known) return known;
  const region: Clip['region'] = { kind: 'polygon', rings: [square.map((point) => subjectFramePoint(basis, point))] };
  squares.set(basis, region);
  return region;
}

/** The faded opacity for paint `shown` of whose outline shows: full at half or more, eased to nothing at none. */
const fadedCap = (cap: number, shown: number) => {
  const t = Math.min(1, Math.max(0, shown / 0.5));
  return cap * t * t * (3 - 2 * t);
};

type Anchored = { readonly key: string; readonly seed: string; readonly basis: SubjectFrameBasis; readonly owner: SubjectPart };

/** The frame's pose and owner, and the paint's key and seed, or null where the frame isn't seen this drawing. */
function anchor(subject: Subject, frameId: string, { address, token }: Pick<SubjectFramePaint, 'address' | 'token'>): Anchored | null {
  const frame = findSubjectFrame(subject, frameId);
  if (!frame) throw new Error(`subject '${subject.id}' has no frame '${frameId}'`);
  if (frame.status.kind === 'unavailable') return null;
  const owner = subject.parts.get(frame.owner)!, key = subjectPaintKey(subject.id, [owner.ref, ...address]);
  return { key, seed: redrawSeed(key, token), basis: frame.status.basis, owner };
}

/**
 * The clips and reserves paint lays under, and its charge, or null when it drops. `lines` is its path, or each of a
 * fill's rings closed; what shows is their mean share.
 */
function placed(subject: Subject, { basis, owner }: Anchored, lines: readonly (readonly Point[])[], charge: DryPaintCharge, options: SubjectFrameMarkOptions) {
  const { square: squareEdge = { kind: 'clip' }, outline = { kind: 'clip' }, hidden = 'drop' } = options;
  const visible = owner.visibility, shown = lines.reduce((sum, line) => sum + shownShare(line, visible), 0) / lines.length;
  if (shown === 0 && hidden === 'drop') return null;
  const domain = edgeClip(squareRegion(basis), squareEdge);
  if (hidden === 'over') return { clips: domain, reserves: [], charge };
  // A hidden owner has no area to clip to: only an overhang, stopping at the parts in front, can still land.
  if (visible.kind === 'hidden' && outline.kind !== 'overhang') return null;
  const clips = [...domain, ...(visible.kind === 'visible' ? edgeClip(subjectAreaRegion(visible.geometry), outline) : [])];
  const reserves = outline.kind === 'overhang' ? nearerParts(subject, owner) : [];
  const faded = hidden === 'fade' ? { ...charge, opacityCap: fadedCap(charge.opacityCap ?? 1, shown) } : charge;
  return { clips, reserves, charge: faded };
}

/** `local` checked to lie in [-1,1]² unless the square overhangs, then projected through `basis`. */
function projected<P extends Point>(basis: SubjectFrameBasis, local: readonly P[], options: SubjectFrameMarkOptions): P[] {
  if (options.square?.kind !== 'overhang' && local.some(({ x, y }) => !(Math.abs(x) <= 1 && Math.abs(y) <= 1))) {
    throw new Error('subject frame paint must lie in the local square [-1,1] unless its square overhangs');
  }
  return local.map((point) => Object.assign({}, point, subjectFramePoint(basis, point)));
}

/**
 * A stroke on frame `frameId`: `localStroke` draws its pen-down path in the frame's local square from the token's
 * random stream, and it comes back projected, clipped and ready to lay; nothing where the frame isn't seen or the
 * mark drops.
 */
export function subjectFrameMarks(subject: Subject, frameId: string, paint: SubjectFramePaint, localStroke: (random: () => number) => Subpath,
  options: SubjectFrameMarkOptions = {}): DirectApplication[] {
  const at = anchor(subject, frameId, paint);
  if (!at) return [];
  const path = projected(at.basis, localStroke(seededRandom(at.seed)), options), laid = placed(subject, at, [path], paint.charge, options);
  if (!laid) return [];
  return [{ key: at.key, seed: at.seed, kind: 'stroke', subpaths: [path], brush: paint.brush, diameterPx: paint.diameterPx, ...laid }];
}

/**
 * A fill on frame `frameId`: `localRings` draws its region in the frame's local square (even-odd rings, from the
 * token's random stream), laid as subjectFrameMarks lays a stroke, its outline measuring what shows.
 */
export function subjectFrameFill(subject: Subject, frameId: string, paint: SubjectFramePaint, localRings: (random: () => number) => readonly (readonly StampPoint[])[],
  options: SubjectFrameMarkOptions = {}): DirectApplication[] {
  const at = anchor(subject, frameId, paint);
  if (!at) return [];
  const rings = localRings(seededRandom(at.seed)).map((ring) => projected(at.basis, ring, options));
  const laid = placed(subject, at, rings.map((ring) => [...ring, ring[0]]), paint.charge, options);
  if (!laid) return [];
  return [{ key: at.key, seed: at.seed, kind: 'fill', area: { region: { kind: 'polygon', rings } }, brush: paint.brush, diameterPx: paint.diameterPx, ...laid }];
}
