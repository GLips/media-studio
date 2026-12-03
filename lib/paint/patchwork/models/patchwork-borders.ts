// patchwork-borders.ts: the borders between a drawing's pieces, traced from its piece raster as one planar network on
// the corners of the sample grid: junctions only where three or more pieces meet, each border between two of them,
// then junctions a hair apart merged into one. Each piece's outline is chained from its own borders, so pieces and
// borders share every edge exactly.

import type { StampPoint } from '#lib/paint/painting/models/stamp-region.ts';

/**
 * A border between piece `left` and piece `right` (indices into the patchwork's pieces, -1 for outside the subject),
 * running `from` one junction `to` another (indices into its junctions), or round a closed loop, with no junction,
 * when `closed`. Walking along it, `left` lies to the left on a y-down page.
 */
export type PatchworkBorder = { readonly points: readonly StampPoint[]; readonly left: number; readonly right: number } & (
  | { readonly closed: false; readonly from: number; readonly to: number }
  | { readonly closed: true }
);

const SMOOTHING_ROUNDS = 4;

type Grid = { readonly columns: number; readonly rows: number };

/** `points` eased toward their neighbours, ends held unless `closed`, then thinned to within `tolerance` of the line. */
function smoothed(points: readonly StampPoint[], closed: boolean, tolerance: number) {
  let line = points.map(p => ({ ...p }));
  const n = line.length, rounds = n > 2 ? SMOOTHING_ROUNDS : 0;
  for (let round = 0; round < rounds; round++) {
    line = line.map((p, i) => {
      if (!closed && (i === 0 || i === n - 1)) return p;
      const a = line[(i - 1 + n) % n], b = line[(i + 1) % n];
      return { x: 0.25 * a.x + 0.5 * p.x + 0.25 * b.x, y: 0.25 * a.y + 0.5 * p.y + 0.25 * b.y };
    });
  }
  return thinned(closed ? [...line, line[0]] : line, tolerance).slice(0, closed ? -1 : undefined);
}

/** Douglas–Peucker: the fewest of `points` within `tolerance` of them all, ends kept. */
function thinned(points: readonly StampPoint[], tolerance: number): StampPoint[] {
  if (points.length < 3) return [...points];
  const a = points[0], b = points.at(-1)!, dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
  let far = 0, at = -1;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const d = length ? Math.abs(dx * (a.y - p.y) - dy * (a.x - p.x)) / length : Math.hypot(p.x - a.x, p.y - a.y);
    if (d > far) { far = d; at = i; }
  }
  if (far <= tolerance) return [a, b];
  return [...thinned(points.slice(0, at + 1), tolerance).slice(0, -1), ...thinned(points.slice(at), tolerance)];
}

/** The network of boundaries between pieces on the corners of the sample grid: its junctions and borders. */
export function tracePatchworkBorders(piece: Int32Array, grid: Grid & { readonly x0: number; readonly y0: number; readonly cell: number }) {
  const { columns, rows, x0, y0, cell } = grid, wide = columns + 1;
  const at = (i: number, j: number) => (i >= 0 && j >= 0 && i < columns && j < rows ? piece[j * columns + i] : -1);
  // Vertical side v = j·wide + i runs down from corner (i, j) between samples (i−1, j) and (i, j); horizontal side
  // h = verticals + j·columns + i runs right from corner (i, j) between (i, j−1) and (i, j).
  const verticals = wide * rows, sides = verticals + columns * (rows + 1);
  const ends = (s: number): [number, number, number, number] => {
    if (s < verticals) { const i = s % wide, j = Math.floor(s / wide); return [j * wide + i, (j + 1) * wide + i, at(i - 1, j), at(i, j)]; }
    const h = s - verticals, i = h % columns, j = Math.floor(h / columns);
    return [j * wide + i, j * wide + i + 1, at(i, j), at(i, j - 1)];
  };
  const boundary = (s: number) => { const [, , l, r] = ends(s); return l !== r; };
  const incident = (c: number) => {
    const i = c % wide, j = Math.floor(c / wide), out: number[] = [];
    if (j > 0 && i <= columns) out.push((j - 1) * wide + i);
    if (j < rows) out.push(j * wide + i);
    if (i > 0) out.push(verticals + j * columns + i - 1);
    if (i < columns) out.push(verticals + j * columns + i);
    return out.filter(boundary);
  };
  const position = (c: number) => ({ x: x0 + (c % wide - 0.5) * cell, y: y0 + (Math.floor(c / wide) - 0.5) * cell });
  const visited = new Uint8Array(sides), junctions: StampPoint[] = [], junctionOf = new Map<number, number>();
  const junctionAt = (c: number) => {
    let id = junctionOf.get(c);
    if (id === undefined) { id = junctions.length; junctionOf.set(c, id); junctions.push(position(c)); }
    return id;
  };
  const borders: PatchworkBorder[] = [];
  const walk = (start: number, first: number) => {
    const [a, , l, r] = ends(first), forward = a === start;
    const left = forward ? l : r, right = forward ? r : l, points = [position(start)];
    let corner = start, side = first;
    for (;;) {
      visited[side] = 1;
      const [p, q] = ends(side);
      corner = p === corner ? q : p;
      points.push(position(corner));
      const next = incident(corner);
      if (next.length !== 2 || corner === start) break;
      side = next[0] === side ? next[1] : next[0];
      if (visited[side]) break;
    }
    const closed = corner === start && incident(start).length === 2;
    const line = smoothed(closed ? points.slice(0, -1) : points, closed, 0.2 * cell);
    borders.push(closed ? { points: line, left, right, closed } : { points: line, left, right, closed, from: junctionAt(start), to: junctionAt(corner) });
  };
  for (let c = 0; c < wide * (rows + 1); c++) {
    const out = incident(c);
    if (out.length === 2 || !out.length) continue;
    for (const side of out) if (!visited[side]) walk(c, side);
  }
  for (let s = 0; s < sides; s++) if (!visited[s] && boundary(s)) walk(ends(s)[0], s);
  return { borders, junctions };
}

/**
 * Junctions joined by a border shorter than `minBorder` become one, where all their borders meet, and that border
 * goes: three pieces meeting a hair from a fourth is one junction of four, not a raster's stutter. Junctions are
 * renumbered densely.
 */
export function mergeCloseJunctions(borders: readonly PatchworkBorder[], junctions: readonly StampPoint[], minBorder: number) {
  const parent = Int32Array.from(junctions, (_, j) => j);
  const root = (j: number): number => (parent[j] === j ? j : (parent[j] = root(parent[j])));
  const short = (border: PatchworkBorder) => !border.closed && border.from !== border.to
    && border.points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - border.points[i].x, p.y - border.points[i].y), 0) < minBorder;
  for (const border of borders) {
    if (!short(border) || border.closed) continue;
    const a = root(border.from), b = root(border.to);
    parent[Math.max(a, b)] = Math.min(a, b);
  }
  const sums = new Map<number, { x: number; y: number; n: number }>();
  junctions.forEach((p, j) => {
    const sum = sums.get(root(j)) ?? { x: 0, y: 0, n: 0 };
    sums.set(root(j), { x: sum.x + p.x, y: sum.y + p.y, n: sum.n + 1 });
  });
  const dense = new Map([...sums.keys()].map((r, i) => [r, i]));
  const merged = [...sums.values()].map(({ x, y, n }) => ({ x: x / n, y: y / n }));
  const kept = borders.flatMap((border): PatchworkBorder[] => {
    if (border.closed) return [border];
    const from = dense.get(root(border.from))!, to = dense.get(root(border.to))!;
    if (from === to && short(border)) return [];
    return [{ ...border, from, to, points: [merged[from], ...border.points.slice(1, -1), merged[to]] }];
  });
  return joinThroughJunctions(kept, merged);
}

/**
 * A junction two borders meet at (all a merge left of a meeting) is no junction: they run on as one border, or close
 * into a loop when they are one border. Unused junctions are dropped and the rest renumbered.
 */
function joinThroughJunctions(borders: readonly PatchworkBorder[], junctions: readonly StampPoint[]) {
  let live = [...borders];
  for (let j = 0; j < junctions.length; j++) {
    const at = live.flatMap((border, c) => (border.closed ? [] : [...(border.from === j ? [c] : []), ...(border.to === j ? [c] : [])]));
    if (at.length !== 2) continue;
    const [a, b] = at.map(c => live[c]);
    if (a.closed || b.closed) continue;
    if (at[0] === at[1]) {
      live[at[0]] = { points: a.points.slice(0, -1), left: a.left, right: a.right, closed: true };
      continue;
    }
    // Orient a to end at j and b to start there; b reversed swaps its sides.
    const first = a.to === j ? a : { ...a, points: a.points.toReversed(), from: a.to, to: a.from, left: a.right, right: a.left };
    const second = b.from === j ? b : { ...b, points: b.points.toReversed(), from: b.to, to: b.from, left: b.right, right: b.left };
    const joined: PatchworkBorder = { points: [...first.points, ...second.points.slice(1)], left: first.left, right: first.right, closed: false, from: first.from, to: second.to };
    live = live.filter((_, c) => c !== at[0] && c !== at[1]);
    live.push(joined);
  }
  const used = [...new Set(live.flatMap(border => (border.closed ? [] : [border.from, border.to])))].toSorted((x, y) => x - y);
  const renumber = new Map(used.map((j, i) => [j, i]));
  return {
    borders: live.map((border): PatchworkBorder => (border.closed ? border : Object.assign({}, border, { from: renumber.get(border.from)!, to: renumber.get(border.to)! }))),
    junctions: used.map(j => junctions[j]),
  };
}

/** Each piece's rings, chained from the borders around it, each walked with the piece on its left. */
export function patchworkPieceRings(borders: readonly PatchworkBorder[], count: number) {
  type Run = { points: readonly StampPoint[]; from: number; to: number };
  const runs = Array.from({ length: count }, (): Run[] => []), rings = Array.from({ length: count }, (): StampPoint[][] => []);
  for (const border of borders) {
    if (border.closed) {
      if (border.left >= 0) rings[border.left].push([...border.points]);
      if (border.right >= 0) rings[border.right].push(border.points.toReversed());
      continue;
    }
    if (border.left >= 0) runs[border.left].push({ points: border.points, from: border.from, to: border.to });
    if (border.right >= 0) runs[border.right].push({ points: border.points.toReversed(), from: border.to, to: border.from });
  }
  runs.forEach((own, p) => {
    const unused = new Set(own);
    for (const start of own) {
      if (!unused.has(start)) continue;
      const ring: StampPoint[] = [];
      let run: Run | undefined = start;
      while (run && unused.has(run)) {
        unused.delete(run);
        ring.push(...run.points.slice(0, -1));
        const end: number = run.to;
        run = [...unused].find(candidate => candidate.from === end);
      }
      rings[p].push(ring);
    }
  });
  return rings;
}
