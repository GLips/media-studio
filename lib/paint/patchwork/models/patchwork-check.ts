// patchwork-check.ts: the rules a sound patchwork keeps, checked on one drawing's. Each border separates two pieces and
// ends at junctions; a junction is where three or more meet; borders never cross, never run close beside one another,
// and are never too short to cut; no piece is under the minimum. surfacePatchwork builds a network that keeps them, and
// this proves it did, drawing by drawing. (A leaded window keeps these rules: its cames are the borders.)

import { stampPolygonInside, stampRingArea, type StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import type { PatchworkNetwork } from './surface-patchwork.ts';

/**
 * `minArea` (px²), the smallest piece; `minWidth` (px), the room two borders keep between them away from a junction
 * they share, so the narrowest a piece may be; `minBorder` (px), the shortest border between two junctions.
 */
export type PatchworkMinimums = { readonly minArea: number; readonly minWidth: number; readonly minBorder: number };

/** Where each kind of fault was found, on the page. */
export type PatchworkFaults = Record<'deadEnd' | 'idleJunction' | 'selfBorder' | 'shortBorder' | 'crossing' | 'narrow' | 'smallPiece', StampPoint[]>;

const lengthOf = (points: readonly StampPoint[]) => points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0);

/** Points along `points` no more than `step` apart, each with its arc length. */
function resampled(points: readonly StampPoint[], closed: boolean, step: number) {
  const line = closed ? [...points, points[0]] : points, out: { x: number; y: number; s: number }[] = [];
  let s = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1], length = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(length / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n, s: s + length * k / n });
    s += length;
  }
  if (!closed) out.push({ ...line.at(-1)!, s });
  return { out, length: s };
}

const turn = (p: StampPoint, q: StampPoint, r: StampPoint) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);

function properCross(a: StampPoint, b: StampPoint, c: StampPoint, d: StampPoint) {
  return turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
}

/** Where `at` falls on the outline `rings`: the nearest point of its nearest edge, as ring, edge (from vertex) and point. */
function outlinePlace(rings: readonly (readonly StampPoint[])[], at: StampPoint) {
  let best = { ring: 0, edge: 0, along: 0, point: at, off: Infinity };
  rings.forEach((ring, r) => ring.forEach((a, edge) => {
    const b = ring[(edge + 1) % ring.length], dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
    const along = length ? Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / length)) : 0;
    const point = { x: a.x + along * dx, y: a.y + along * dy }, off = Math.hypot(point.x - at.x, point.y - at.y);
    if (off < best.off) best = { ring: r, edge, along, point, off };
  }));
  return best;
}

/**
 * Each place two borders run closer than `minWidth`: away from a junction both reach, or along one border folding back
 * on itself, unless the narrow cuts off a tip of its piece under `minArea`, which their lead covers.
 * `piece` is the piece between them (the side both borders bound), or -1 for the outside.
 */
export function patchworkNarrows(map: PatchworkNetwork, minimums: PatchworkMinimums): { readonly site: StampPoint; readonly piece: number }[] {
  const tile = minimums.minWidth, bins = new Map<string, { border: number; x: number; y: number; s: number }[]>(), narrows: { site: StampPoint; piece: number }[] = [];
  const lines = map.borders.map((border, c) => {
    const { out, length } = resampled(border.points, border.closed, minimums.minWidth / 3);
    for (const p of out) {
      const key = `${Math.floor(p.x / tile)},${Math.floor(p.y / tile)}`, bin = bins.get(key);
      const entry = { border: c, ...p };
      if (bin) bin.push(entry);
      else bins.set(key, [entry]);
    }
    return { out, length };
  });
  const junctionsOf = (c: number) => { const border = map.borders[c]; return border.closed ? [] : [border.from, border.to]; };
  const nearJunction = (p: StampPoint, junction: number) => Math.hypot(p.x - map.junctions[junction].x, p.y - map.junctions[junction].y) < 2 * minimums.minWidth;
  // The smaller side of `piece` a chord from p to q cuts off: a tip under minArea is lead's to cover, not a neck. The
  // sites lie on the piece's outline, which shares every edge with its borders, so the chord splits it where they fall.
  const cutOff = (piece: number, p: StampPoint, q: StampPoint) => {
    if (piece < 0) return Infinity;
    const rings = map.pieces[piece].rings, from = outlinePlace(rings, p), to = outlinePlace(rings, q);
    // A chord from an outline to a hole's cuts nothing off: the piece runs on round the hole either way.
    if (from.ring !== to.ring) return Infinity;
    const ring = rings[from.ring], ahead = to.edge > from.edge || (to.edge === from.edge && to.along >= from.along);
    const span = (to.edge - from.edge + ring.length) % ring.length || (ahead ? 0 : ring.length);
    // The outline from p's point forward to q's, closed by the chord.
    const part = Math.abs(stampRingArea([from.point, ...Array.from({ length: span }, (_, k) => ring[(from.edge + 1 + k) % ring.length]), to.point]));
    return Math.min(part, Math.abs(stampRingArea(ring)) - part);
  };
  const sharedSides = (c: number, d: number) => [map.borders[c].left, map.borders[c].right].filter(side => side === map.borders[d].left || side === map.borders[d].right);
  const between = (c: number, i: number, d: number, q: StampPoint) => {
    const a = map.borders[c], b = map.borders[d], shared = sharedSides(c, d);
    if (shared.length === 1) return shared[0];
    // One border folding back, or two bounding the same two pieces: the piece the gap's middle lies in. The side the
    // gap opens to by the border's direction misreads a tight fold, so a piece's thin neck read as a neck of outside.
    const p = lines[c].out[i], mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    const holds = (side: number) => side >= 0 && map.pieces[side].rings.filter(ring => stampPolygonInside(ring, mid.x, mid.y)).length % 2 === 1;
    return [a.left, a.right, b.left, b.right].find(holds) ?? -1;
  };
  const reported = new Set<string>();
  map.borders.forEach((border, c) => {
    for (const [i, p] of lines[c].out.entries()) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        for (const q of bins.get(`${Math.floor(p.x / tile) + dx},${Math.floor(p.y / tile) + dy}`) ?? []) {
          if (q.border < c || Math.hypot(p.x - q.x, p.y - q.y) >= minimums.minWidth) continue;
          if (q.border === c) {
            const apart = border.closed ? Math.min(Math.abs(p.s - q.s), lines[c].length - Math.abs(p.s - q.s)) : Math.abs(p.s - q.s);
            if (apart < Math.PI * minimums.minWidth) continue;
          } else if (junctionsOf(c).some(j => junctionsOf(q.border).includes(j) && nearJunction(p, j) && nearJunction(q, j))) continue;
          const site = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, key = `${Math.round(site.x / minimums.minWidth)},${Math.round(site.y / minimums.minWidth)}`, piece = between(c, i, q.border, q);
          // A chord along a piece both borders bound cuts its tip off, whichever side the middle falls on.
          if (reported.has(key) || [piece, ...sharedSides(c, q.border)].some(side => cutOff(side, p, q) < minimums.minArea)) continue;
          reported.add(key);
          narrows.push({ site, piece });
        }
      }
    }
  });
  return narrows;
}

/** Every fault in `map` under `minimums`. */
export function patchworkFaults(map: PatchworkNetwork, minimums: PatchworkMinimums): PatchworkFaults {
  const faults: PatchworkFaults = { deadEnd: [], idleJunction: [], selfBorder: [], shortBorder: [], crossing: [], narrow: [], smallPiece: [] };
  const degree = new Uint32Array(map.junctions.length);
  for (const border of map.borders) {
    if (border.left === border.right) faults.selfBorder.push(border.points[0]);
    if (border.closed) continue;
    degree[border.from]++;
    degree[border.to]++;
    if (lengthOf(border.points) < minimums.minBorder) faults.shortBorder.push(border.points[Math.floor(border.points.length / 2)]);
  }
  degree.forEach((n, j) => {
    if (n === 1) faults.deadEnd.push(map.junctions[j]);
    else if (n === 2) faults.idleJunction.push(map.junctions[j]);
  });
  for (const piece of map.pieces) {
    const area = Math.abs(piece.rings.reduce((sum, ring) => sum + stampRingArea(ring), 0));
    if (area < minimums.minArea) faults.smallPiece.push(piece.rings[0]?.[0] ?? { x: NaN, y: NaN });
  }

  faults.narrow.push(...patchworkNarrows(map, minimums).map(narrow => narrow.site));

  // Crossings between segments of different borders, or of one border, sharing no end.
  const segments = map.borders.flatMap((border, c) => {
    const line = border.closed ? [...border.points, border.points[0]] : border.points;
    return line.slice(1).map((b, i) => ({ c, a: line[i], b, x0: Math.min(line[i].x, b.x), x1: Math.max(line[i].x, b.x), y0: Math.min(line[i].y, b.y), y1: Math.max(line[i].y, b.y) }));
  }).toSorted((s, t) => s.x0 - t.x0);
  for (const [i, s] of segments.entries()) for (let j = i + 1; j < segments.length && segments[j].x0 <= s.x1; j++) {
    const t = segments[j];
    if (t.y0 > s.y1 || s.y0 > t.y1) continue;
    if (properCross(s.a, s.b, t.a, t.b)) faults.crossing.push({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 });
  }
  return faults;
}

/** Throw, naming `label` and each fault's count and first site, unless `map` keeps every rule under `minimums`. */
export function checkPatchwork(map: PatchworkNetwork, minimums: PatchworkMinimums, label: string): void {
  const found = Object.entries(patchworkFaults(map, minimums)).filter(([, sites]) => sites.length);
  if (found.length) {
    throw new Error(`${label}: breaks the patchwork's minimums: ${found.map(([kind, sites]) => `${kind} ×${sites.length} (first at ${Math.round(sites[0].x)}, ${Math.round(sites[0].y)})`).join(', ')}`);
  }
}
