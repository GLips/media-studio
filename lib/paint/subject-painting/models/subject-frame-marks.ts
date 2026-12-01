import type { Clip, Edge, Footprint, PaintCharge, Roughness, Subpath } from '#lib/paint/document/models/painting-document.ts';
import { stampPolygonInside } from '#lib/paint/painting/models/stamp-region.ts';
import { subjectFramePoint, type SubjectFrame } from '#lib/paint/subject/models/subject-frame.ts';
import type { SubjectArea, Visibility } from '#lib/paint/subject/models/subject-geometry.ts';
import type { Subject } from '#lib/paint/subject/models/subject.ts';
import { seededRandom } from '#lib/picture/motion/models/random.ts';
import { redrawSeed, type RedrawToken } from '#lib/timing/drawings/models/drawing-schedule.ts';
import { subjectAreaRegion } from './subject-document-geometry.ts';
import type { SubjectPaintKey } from './subject-painter.ts';

const square = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }] as const;

/**
 * How a mark meets a boundary. `clip` cuts its whole footprint there; `feather` fades it to nothing over `widthPx`
 * inside the line; `overhang` carries it past, fading out `reachPx` beyond (left out: as far as the stroke goes).
 */
export type SubjectMarkEdge =
  | { readonly kind: 'clip' }
  | { readonly kind: 'feather'; readonly widthPx: number; readonly roughness?: Roughness }
  | { readonly kind: 'overhang'; readonly reachPx?: number; readonly roughness?: Roughness };

/**
 * A mark none of whose path shows on its owner. `drop` lays nothing. `keep` lays it under the same clips, so it holds
 * its place and a brush wider than the hidden path still shows at the edge. `over` paints over whatever hides it, with
 * no outline clip and no occlusion: a gesture line through a hand.
 */
export type SubjectHiddenMark = 'drop' | 'keep' | 'over';

/**
 * The edges at the frame's square and at the owner's visible `outline` (each clip by default), and the `hidden`
 * policy (drop). An outline overhang stops at every other part of `occluders`, so a nearer hand still covers the mark.
 * It can't tell a part behind the owner from one in front, so it reaches only the ground.
 */
export type SubjectFrameMarkOptions = { readonly square?: SubjectMarkEdge; readonly hidden?: SubjectHiddenMark } & (
  | { readonly outline?: Exclude<SubjectMarkEdge, { readonly kind: 'overhang' }>; readonly occluders?: never }
  | { readonly outline: Extract<SubjectMarkEdge, { readonly kind: 'overhang' }>; readonly occluders: Pick<Subject, 'parts'> }
);

/** One anchored mark: the geometry to spread into a stroke application, and the share of its path that shows. */
export type SubjectFrameMark = {
  readonly stroke: { readonly key: SubjectPaintKey; readonly seed: string; readonly subpaths: readonly Subpath[]; readonly clips: readonly Clip[]; readonly reserves: readonly Footprint[] };
  readonly shown: number;
};

/** Points each segment of a mark's path is sampled at when measuring what of it shows. */
const SHOWN_SAMPLES = 6;

/** Whether `point` lies in `area`, its rings read even-odd. */
function areaInside(area: SubjectArea, { x, y }: { readonly x: number; readonly y: number }): boolean {
  return area.rings.reduce((inside, ring) => inside !== stampPolygonInside(ring, x, y), false);
}

/** The share of `path`'s samples lying on `visible`: 0 when hidden. */
function shownShare(path: Subpath, visible: Visibility<SubjectArea>): number {
  if (visible.kind === 'hidden') return 0;
  const samples = path.length < 2 ? path : path.slice(1).flatMap((b, i) => {
    const a = path[i];
    return Array.from({ length: SHOWN_SAMPLES }, (_, k) => ({ x: a.x + (b.x - a.x) * k / SHOWN_SAMPLES, y: a.y + (b.y - a.y) * k / SHOWN_SAMPLES }));
  }).concat(path.at(-1)!);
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

/**
 * Draw one addressed stroke on a named frame: its owner's visibility, a subjectPaintKey (actor, part, contribution,
 * mark), and a pen-down path in the local square [-1,1]² from the token's random stream. Spread `stroke` into a
 * stroke application; its clips and reserves bind the whole footprint, so keep them when adding your own. An
 * unavailable frame yields nothing.
 */
export function subjectFrameMarks(frame: SubjectFrame, visible: Visibility<SubjectArea>, key: SubjectPaintKey, token: RedrawToken,
  localStroke: (random: () => number) => Subpath, options: SubjectFrameMarkOptions = {},
): SubjectFrameMark[] {
  const { square: squareEdge = { kind: 'clip' }, hidden = 'drop' } = options;
  const outline = options.outline ?? { kind: 'clip' };
  if (frame.status.kind === 'unavailable') return [];
  const { basis } = frame.status;
  const seed = redrawSeed(key, token);
  const points = localStroke(seededRandom(seed));
  if (points.some(({ x, y }) => !(Math.abs(x) <= 1 && Math.abs(y) <= 1))) throw new Error('subject frame mark points must lie in the local square [-1,1]');
  const path = points.map((point) => Object.assign({}, point, subjectFramePoint(basis, point)));
  const shown = shownShare(path, visible);
  if (shown === 0 && hidden === 'drop') return [];
  const domain = edgeClip({ kind: 'polygon', rings: [square.map((point) => subjectFramePoint(basis, point))] }, squareEdge);
  if (hidden === 'over') return [{ stroke: { key, seed, subpaths: [path], clips: domain, reserves: [] }, shown }];
  // A hidden owner has no area to clip to: only an overhang, stopping at the parts in front, can still land.
  if (visible.kind === 'hidden' && outline.kind !== 'overhang') return [];
  const owner = visible.kind === 'visible' ? edgeClip(subjectAreaRegion(visible.geometry), outline) : [];
  let reserves: Footprint[] = [];
  if (options.occluders) {
    reserves = [...options.occluders.parts.values()].flatMap((part) => (part.visibility.kind === 'visible' && part.id !== frame.owner
      ? [{ kind: 'region', region: subjectAreaRegion(part.visibility.geometry) }] : []));
  }
  return [{ stroke: { key, seed, subpaths: [path], clips: [...domain, ...owner], reserves }, shown }];
}

/**
 * `charge` faded as its mark hides: full at `shown` ≥ `full`, nothing at `shown` ≤ `gone`, eased between. Lay the
 * mark with `hidden: 'keep'` so it fades out rather than dropping when its path last shows.
 */
export function subjectMarkFadedCharge(charge: PaintCharge, shown: number, { gone = 0, full = 0.5 }: { readonly gone?: number; readonly full?: number } = {}): PaintCharge {
  const t = Math.min(1, Math.max(0, (shown - gone) / (full - gone)));
  return { ...charge, opacityCap: (charge.opacityCap ?? 1) * t * t * (3 - 2 * t) };
}
