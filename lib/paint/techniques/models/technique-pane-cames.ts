// technique-pane-cames.ts: the lead between a drawing's pieces of glass, traced from its piece raster as one planar network
// on the corners of the sample grid: joints only where three or more pieces meet, each came between two of them, then
// joints a hair apart joined as a glazier would. Each piece's outline is chained from its own cames, so glass and lead
// share every edge exactly.

import type { StampPoint } from '#lib/paint/painting/models/stamp-region.ts';

/**
 * A came: lead between piece `left` and piece `right` (indices into the map's pieces, -1 for outside the subject),
 * running `from` one joint `to` another (indices into its joints), or round a closed loop, with no joint, when
 * `closed`. Walking along it, `left` lies to the left on a y-down page.
 */
export type TechniqueCame = { readonly points: readonly StampPoint[]; readonly left: number; readonly right: number } & (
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

/** The network of boundaries between pieces on the corners of the sample grid: its joints and cames. */
export function traceCames(piece: Int32Array, grid: Grid & { readonly x0: number; readonly y0: number; readonly cell: number }) {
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
  const visited = new Uint8Array(sides), joints: StampPoint[] = [], jointOf = new Map<number, number>();
  const jointAt = (c: number) => {
    let id = jointOf.get(c);
    if (id === undefined) { id = joints.length; jointOf.set(c, id); joints.push(position(c)); }
    return id;
  };
  const cames: TechniqueCame[] = [];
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
    cames.push(closed ? { points: line, left, right, closed } : { points: line, left, right, closed, from: jointAt(start), to: jointAt(corner) });
  };
  for (let c = 0; c < wide * (rows + 1); c++) {
    const out = incident(c);
    if (out.length === 2 || !out.length) continue;
    for (const side of out) if (!visited[side]) walk(c, side);
  }
  for (let s = 0; s < sides; s++) if (!visited[s] && boundary(s)) walk(ends(s)[0], s);
  return { cames, joints };
}

/**
 * Joints joined by a came shorter than `minCame` become one, where all their cames meet, and that came goes: three
 * pieces meeting a hair from a fourth is one joint of four to a glazier. Joints are renumbered densely.
 */
export function contractShortCames(cames: readonly TechniqueCame[], joints: readonly StampPoint[], minCame: number) {
  const parent = Int32Array.from(joints, (_, j) => j);
  const root = (j: number): number => (parent[j] === j ? j : (parent[j] = root(parent[j])));
  const short = (came: TechniqueCame) => !came.closed && came.from !== came.to
    && came.points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - came.points[i].x, p.y - came.points[i].y), 0) < minCame;
  for (const came of cames) {
    if (!short(came) || came.closed) continue;
    const a = root(came.from), b = root(came.to);
    parent[Math.max(a, b)] = Math.min(a, b);
  }
  const sums = new Map<number, { x: number; y: number; n: number }>();
  joints.forEach((p, j) => {
    const sum = sums.get(root(j)) ?? { x: 0, y: 0, n: 0 };
    sums.set(root(j), { x: sum.x + p.x, y: sum.y + p.y, n: sum.n + 1 });
  });
  const dense = new Map([...sums.keys()].map((r, i) => [r, i]));
  const merged = [...sums.values()].map(({ x, y, n }) => ({ x: x / n, y: y / n }));
  const kept = cames.flatMap((came): TechniqueCame[] => {
    if (came.closed) return [came];
    const from = dense.get(root(came.from))!, to = dense.get(root(came.to))!;
    if (from === to && short(came)) return [];
    return [{ ...came, from, to, points: [merged[from], ...came.points.slice(1, -1), merged[to]] }];
  });
  return joinThroughJoints(kept, merged);
}

/**
 * A joint two cames meet at (all a contraction left of a meeting) is no joint: they run on as one came, or close
 * into a loop when they are one came. Unused joints are dropped and the rest renumbered.
 */
function joinThroughJoints(cames: readonly TechniqueCame[], joints: readonly StampPoint[]) {
  let live = [...cames];
  for (let j = 0; j < joints.length; j++) {
    const at = live.flatMap((came, c) => (came.closed ? [] : [...(came.from === j ? [c] : []), ...(came.to === j ? [c] : [])]));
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
    const joined: TechniqueCame = { points: [...first.points, ...second.points.slice(1)], left: first.left, right: first.right, closed: false, from: first.from, to: second.to };
    live = live.filter((_, c) => c !== at[0] && c !== at[1]);
    live.push(joined);
  }
  const used = [...new Set(live.flatMap(came => (came.closed ? [] : [came.from, came.to])))].toSorted((x, y) => x - y);
  const renumber = new Map(used.map((j, i) => [j, i]));
  return {
    cames: live.map((came): TechniqueCame => (came.closed ? came : Object.assign({}, came, { from: renumber.get(came.from)!, to: renumber.get(came.to)! }))),
    joints: used.map(j => joints[j]),
  };
}

/** Each piece's rings, chained from the cames on its border, each walked with the piece on its left. */
export function pieceRings(cames: readonly TechniqueCame[], count: number) {
  type Run = { points: readonly StampPoint[]; from: number; to: number };
  const runs = Array.from({ length: count }, (): Run[] => []), rings = Array.from({ length: count }, (): StampPoint[][] => []);
  for (const came of cames) {
    if (came.closed) {
      if (came.left >= 0) rings[came.left].push([...came.points]);
      if (came.right >= 0) rings[came.right].push(came.points.toReversed());
      continue;
    }
    if (came.left >= 0) runs[came.left].push({ points: came.points, from: came.from, to: came.to });
    if (came.right >= 0) runs[came.right].push({ points: came.points.toReversed(), from: came.to, to: came.from });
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
