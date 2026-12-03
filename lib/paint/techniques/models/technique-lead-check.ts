// technique-lead-check.ts: the rules a real leaded window keeps, checked on one drawing's pane map. Each came separates two
// pieces and ends at joints; a joint is where three or more meet; cames never cross, never run close beside one
// another, and are never too short to cut; no piece is under the minimum. techniquePaneMap builds a network that keeps
// them, and this proves it did, drawing by drawing.

import { stampRingArea, type StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import type { TechniquePaneMap } from './technique-pane-map.ts';

/**
 * `minArea` (px²), the smallest piece; `minWidth` (px), the clear glass two cames keep between them away from a joint
 * they share, so the narrowest a piece may be; `minCame` (px), the shortest came between two joints.
 */
export type TechniqueLeadRules = { readonly minArea: number; readonly minWidth: number; readonly minCame: number };

/** Where each kind of fault was found, on the page. */
export type TechniqueLeadFaults = Record<'stub' | 'falseJoint' | 'separatesNothing' | 'fragment' | 'crossing' | 'parallel' | 'smallPane', StampPoint[]>;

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

/**
 * Each place two cames run closer than `minWidth`: away from a joint both reach, or along one came folding back on
 * itself. `piece` is the glass between them (the side both cames bound), or -1 for the outside.
 */
export function techniqueLeadNarrows(map: TechniquePaneMap, rules: TechniqueLeadRules): { readonly site: StampPoint; readonly piece: number }[] {
  const tile = rules.minWidth, bins = new Map<string, { came: number; x: number; y: number; s: number }[]>(), narrows: { site: StampPoint; piece: number }[] = [];
  const lines = map.cames.map((came, c) => {
    const { out, length } = resampled(came.points, came.closed, rules.minWidth / 3);
    for (const p of out) {
      const key = `${Math.floor(p.x / tile)},${Math.floor(p.y / tile)}`, bin = bins.get(key);
      const entry = { came: c, ...p };
      if (bin) bin.push(entry);
      else bins.set(key, [entry]);
    }
    return { out, length };
  });
  const jointsOf = (c: number) => { const came = map.cames[c]; return came.closed ? [] : [came.from, came.to]; };
  const nearJoint = (p: StampPoint, joint: number) => Math.hypot(p.x - map.joints[joint].x, p.y - map.joints[joint].y) < 2 * rules.minWidth;
  const between = (c: number, i: number, d: number, q: StampPoint) => {
    const a = map.cames[c], b = map.cames[d], shared = [a.left, a.right].filter(side => side === b.left || side === b.right);
    if (shared.length === 1) return shared[0];
    // One came folding back, or two bounding the same two pieces: the glass is on the side the gap opens to.
    const line = lines[c].out, p = line[i], next = line[Math.min(i + 1, line.length - 1)], prev = line[Math.max(i - 1, 0)];
    // A came's left is its direction turned by (−dy, dx), as techniquePaneMap traces it.
    const leftward = -(next.y - prev.y) * (q.x - p.x) + (next.x - prev.x) * (q.y - p.y);
    return leftward > 0 ? a.left : a.right;
  };
  const reported = new Set<string>();
  map.cames.forEach((came, c) => {
    for (const [i, p] of lines[c].out.entries()) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        for (const q of bins.get(`${Math.floor(p.x / tile) + dx},${Math.floor(p.y / tile) + dy}`) ?? []) {
          if (q.came < c || Math.hypot(p.x - q.x, p.y - q.y) >= rules.minWidth) continue;
          if (q.came === c) {
            const apart = came.closed ? Math.min(Math.abs(p.s - q.s), lines[c].length - Math.abs(p.s - q.s)) : Math.abs(p.s - q.s);
            if (apart < Math.PI * rules.minWidth) continue;
          } else if (jointsOf(c).some(j => jointsOf(q.came).includes(j) && nearJoint(p, j) && nearJoint(q, j))) continue;
          const site = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, key = `${Math.round(site.x / rules.minWidth)},${Math.round(site.y / rules.minWidth)}`;
          if (!reported.has(key)) { reported.add(key); narrows.push({ site, piece: between(c, i, q.came, q) }); }
        }
      }
    }
  });
  return narrows;
}

/** Every fault in `map` under `rules`. */
export function techniqueLeadFaults(map: TechniquePaneMap, rules: TechniqueLeadRules): TechniqueLeadFaults {
  const faults: TechniqueLeadFaults = { stub: [], falseJoint: [], separatesNothing: [], fragment: [], crossing: [], parallel: [], smallPane: [] };
  const degree = new Uint32Array(map.joints.length);
  for (const came of map.cames) {
    if (came.left === came.right) faults.separatesNothing.push(came.points[0]);
    if (came.closed) continue;
    degree[came.from]++;
    degree[came.to]++;
    if (lengthOf(came.points) < rules.minCame) faults.fragment.push(came.points[Math.floor(came.points.length / 2)]);
  }
  degree.forEach((n, j) => {
    if (n === 1) faults.stub.push(map.joints[j]);
    else if (n === 2) faults.falseJoint.push(map.joints[j]);
  });
  for (const piece of map.pieces) {
    const area = Math.abs(piece.rings.reduce((sum, ring) => sum + stampRingArea(ring), 0));
    if (area < rules.minArea) faults.smallPane.push(piece.rings[0]?.[0] ?? { x: NaN, y: NaN });
  }

  faults.parallel.push(...techniqueLeadNarrows(map, rules).map(narrow => narrow.site));

  // Crossings between segments of different cames, or of one came, sharing no end.
  const segments = map.cames.flatMap((came, c) => {
    const line = came.closed ? [...came.points, came.points[0]] : came.points;
    return line.slice(1).map((b, i) => ({ c, a: line[i], b, x0: Math.min(line[i].x, b.x), x1: Math.max(line[i].x, b.x), y0: Math.min(line[i].y, b.y), y1: Math.max(line[i].y, b.y) }));
  }).toSorted((s, t) => s.x0 - t.x0);
  for (const [i, s] of segments.entries()) for (let j = i + 1; j < segments.length && segments[j].x0 <= s.x1; j++) {
    const t = segments[j];
    if (t.y0 > s.y1 || s.y0 > t.y1) continue;
    if (properCross(s.a, s.b, t.a, t.b)) faults.crossing.push({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 });
  }
  return faults;
}

/** Throw, naming `label` and each fault's count and first site, unless `map` keeps every rule. */
export function checkTechniqueLeading(map: TechniquePaneMap, rules: TechniqueLeadRules, label: string): void {
  const found = Object.entries(techniqueLeadFaults(map, rules)).filter(([, sites]) => sites.length);
  if (found.length) {
    throw new Error(`${label}: the lead breaks a window's rules: ${found.map(([kind, sites]) => `${kind} ×${sites.length} (first at ${Math.round(sites[0].x)}, ${Math.round(sites[0].y)})`).join(', ')}`);
  }
}
