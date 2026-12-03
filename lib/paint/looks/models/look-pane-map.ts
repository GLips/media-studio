// look-pane-map.ts: one drawing's window: the subject's panes as this pose shows them, and the lead between them.
// Each covered sample takes its pane from the cut made once at rest (look-surface-panes.ts); a part ruled painted
// takes the pane around it. Settling glazes glass too small or thin to cut into its neighbours. The cames are the
// boundaries between what's left, traced as one planar network, then mended against the lead check's own faults
// until it passes. Each pane's outline is chained from its own cames, so glass and lead share every edge.
import { stampRingArea, type StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import type { Subject } from '#lib/paint/subject/models/subject.ts';
import type { SubjectSampleLayout, SubjectSurfaceAddress } from '#lib/paint/subject/models/subject-evidence.ts';
import { lookLeadFaults, lookLeadNarrows, type LookLeadRules } from './look-lead-check.ts';
import type { LookPaneOf, LookSurfacePane } from './look-surface-panes.ts';

/**
 * `paneOf` (lookSurfacePaneCut) says which pane each address lies in. The rules are those checkLookLeading holds the
 * map to: a smaller or narrower piece is glazed into its neighbour, and a came shorter than `minCame` between two
 * joints shrinks to one joint where all their cames meet.
 */
export type LookPaneMapSettings = LookLeadRules & { readonly paneOf: (address: SubjectSurfaceAddress) => LookPaneOf };

/**
 * A piece of glass as this drawing shows it: its pane, and its outline as rings read even-odd. One pane split by an
 * occluder shows as several pieces, each held to the minimum size on its own.
 */
export type LookGlassPiece = { readonly pane: LookSurfacePane; readonly area: number; readonly rings: readonly (readonly StampPoint[])[] };

/**
 * A came: lead between piece `left` and piece `right` (indices into the map's pieces, -1 for outside the subject),
 * running `from` one joint `to` another (indices into its joints), or round a closed loop, with no joint, when
 * `closed`. Walking along it, `left` lies to the left on a y-down page.
 */
export type LookCame = { readonly points: readonly StampPoint[]; readonly left: number; readonly right: number } & (
  | { readonly closed: false; readonly from: number; readonly to: number }
  | { readonly closed: true }
);

export type LookPaneMap = { readonly pieces: readonly LookGlassPiece[]; readonly cames: readonly LookCame[]; readonly joints: readonly StampPoint[] };

const PAINTED = -2, HOLE = -3;
/** The view normal's z under which the surface is turned too far edge-on to show glass of its own. */
const GRAZING = 0.3;
const SMOOTHING_ROUNDS = 4;

type Grid = { readonly columns: number; readonly rows: number };

/**
 * Samples marked `marker` take the label of the nearest labelled sample they connect to; a marked island touching
 * none takes `island`'s, given its first sample, for all of it.
 */
function spread(label: Int32Array, marker: number, { columns }: Grid, island: (k: number) => number) {
  const queue: number[] = [];
  for (let k = 0; k < label.length; k++) if (label[k] >= 0) queue.push(k);
  for (let head = 0; head < queue.length; head++) {
    const k = queue[head], x = k % columns;
    for (const n of [x > 0 ? k - 1 : -1, x + 1 < columns ? k + 1 : -1, k - columns, k + columns]) {
      if (n < 0 || n >= label.length || label[n] !== marker) continue;
      label[n] = label[k];
      queue.push(n);
    }
  }
  for (let k = 0; k < label.length; k++) {
    if (label[k] !== marker) continue;
    label[k] = island(k);
    const flood = [k];
    for (let head = 0; head < flood.length; head++) {
      const at = flood[head], x = at % columns;
      for (const n of [x > 0 ? at - 1 : -1, x + 1 < columns ? at + 1 : -1, at - columns, at + columns]) {
        if (n < 0 || n >= label.length || label[n] !== marker) continue;
        label[n] = label[k];
        flood.push(n);
      }
    }
  }
}

/**
 * Outside the subject, a gap narrower than `minWidth` between covered samples (a slot between a bar and the slate, a
 * notch at an armpit) is glazed with the nearer side's pane: a came either side of a hair of nothing is no window.
 */
function closeGaps(label: Int32Array, { columns, rows }: Grid, cell: number, minWidth: number) {
  const before = label.slice(), steps = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;
  const at = (i: number, j: number) => (i >= 0 && j >= 0 && i < columns && j < rows ? before[j * columns + i] : -1);
  for (let k = 0; k < label.length; k++) {
    if (before[k] >= 0) continue;
    const i = k % columns, j = Math.floor(k / columns);
    for (const [di, dj] of steps) {
      const reach = Math.ceil(minWidth / (cell * Math.hypot(di, dj)));
      let ahead = 0, behind = 0;
      while (ahead < reach && at(i + (ahead + 1) * di, j + (ahead + 1) * dj) < 0) ahead++;
      while (behind < reach && at(i - (behind + 1) * di, j - (behind + 1) * dj) < 0) behind++;
      const front = at(i + (ahead + 1) * di, j + (ahead + 1) * dj), back = at(i - (behind + 1) * di, j - (behind + 1) * dj);
      if (front < 0 || back < 0 || (ahead + behind + 1) * cell * Math.hypot(di, dj) >= minWidth) continue;
      label[k] = ahead <= behind ? front : back;
      break;
    }
  }
}

/**
 * Where a label touches itself only diagonally across a 2 × 2 block, two cames would kiss at a point. Each pinch is
 * resolved by taking glass away, never adding it (a pinched corner goes to a neighbour, or the outside), so the
 * passes settle.
 */
function unpinch(label: Int32Array, { columns, rows }: Grid) {
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (let j = 0; j + 1 < rows; j++) for (let i = 0; i + 1 < columns; i++) {
      const k = j * columns + i, block = [k, k + 1, k + columns + 1, k + columns];
      for (const corner of [0, 1]) {
        const [p, q, r, t] = [block[corner], block[corner + 1], block[corner + 2], block[(corner + 3) % 4]];
        const x = label[p];
        if (label[r] !== x || label[q] === x || label[t] === x) continue;
        if (x < 0) label[q] = -1;
        else label[r] = label[q] < 0 || label[t] < 0 ? -1 : label[q];
        changed = true;
        break;
      }
    }
    if (!changed) return;
  }
}

/** 4-connected pieces of equal label; -1 stays outside. */
function piecesOf(label: Int32Array, { columns }: Grid) {
  const piece = new Int32Array(label.length).fill(-1), labels: number[] = [];
  for (let k = 0; k < label.length; k++) {
    if (label[k] < 0 || piece[k] >= 0) continue;
    const id = labels.length, flood = [k];
    labels.push(label[k]);
    piece[k] = id;
    for (let head = 0; head < flood.length; head++) {
      const at = flood[head], x = at % columns;
      for (const n of [x > 0 ? at - 1 : -1, x + 1 < columns ? at + 1 : -1, at - columns, at + columns]) {
        if (n < 0 || n >= label.length || piece[n] >= 0 || label[n] !== label[k]) continue;
        piece[n] = id;
        flood.push(n);
      }
    }
  }
  return { piece, labels };
}

/** `distance` relaxed in cells (1 across, √2 diagonally) from wherever it is already low, within each piece. */
function chamfer(distance: Float64Array, piece: Int32Array, { columns, rows }: Grid) {
  const relax = (k: number, i: number, j: number, di: number, dj: number, w: number) => {
    const x = i + di, y = j + dj;
    if (x < 0 || y < 0 || x >= columns || y >= rows || piece[y * columns + x] !== piece[k]) return;
    distance[k] = Math.min(distance[k], distance[y * columns + x] + w);
  };
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
    const k = j * columns + i;
    if (piece[k] < 0) continue;
    relax(k, i, j, -1, 0, 1); relax(k, i, j, 0, -1, 1); relax(k, i, j, -1, -1, Math.SQRT2); relax(k, i, j, 1, -1, Math.SQRT2);
  }
  for (let j = rows - 1; j >= 0; j--) for (let i = columns - 1; i >= 0; i--) {
    const k = j * columns + i;
    if (piece[k] < 0) continue;
    relax(k, i, j, 1, 0, 1); relax(k, i, j, 0, 1, 1); relax(k, i, j, 1, 1, Math.SQRT2); relax(k, i, j, -1, 1, Math.SQRT2);
  }
  return distance;
}

/**
 * Samples no disc `minWidth` across fits over within their piece: slivers, tails and necks, the glass a glazier can't
 * cut (a morphological opening's leftovers). A piece too thin anywhere is all of them.
 */
function thinSamples(piece: Int32Array, grid: Grid, cell: number, minWidth: number) {
  const { columns, rows } = grid, other = (i: number, j: number, p: number) => i < 0 || j < 0 || i >= columns || j >= rows || piece[j * columns + i] !== p;
  const reach = chamfer(Float64Array.from(piece, (p, k) => {
    const i = k % columns, j = Math.floor(k / columns);
    return p >= 0 && (other(i - 1, j, p) || other(i + 1, j, p) || other(i, j - 1, p) || other(i, j + 1, p)) ? 1 : Infinity;
  }), piece, grid);
  // A run of n samples reaches ⌈n/2⌉ at its middle, so a centre reaching `radius` is the middle of one a sample wider
  // than minWidth, the margin smoothing its cames takes; whatever lies within its disc is thick.
  const radius = Math.ceil((minWidth / cell + 1) / 2);
  const fromCentre = chamfer(Float64Array.from(reach, r => (r >= radius ? 0 : Infinity)), piece, grid);
  // Every corner of a piece is narrower than any disc at its tip. Where three pieces (or two and the outside) meet,
  // that narrowing is the joint's, which a glazier cuts, so only glass away from joints counts as thin.
  const junction = new Float64Array(piece.length).fill(Infinity);
  for (let j = 0; j + 1 < rows; j++) for (let i = 0; i + 1 < columns; i++) {
    const block = [j * columns + i, j * columns + i + 1, (j + 1) * columns + i, (j + 1) * columns + i + 1];
    if (new Set(block.map(k => piece[k])).size >= 3) for (const k of block) junction[k] = 0;
  }
  const fromJunction = chamfer(junction, new Int32Array(piece.length), grid);
  return Uint8Array.from(piece, (p, k) => Number(p >= 0 && fromCentre[k] > radius - 1 && fromJunction[k] > 2 * radius));
}

/** How many sample sides each piece shares with each other piece. */
function borders(piece: Int32Array, count: number, { columns }: Grid) {
  const shared = Array.from({ length: count }, () => new Map<number, number>());
  const add = (a: number, b: number) => {
    if (a < 0 || b < 0 || a === b) return;
    shared[a].set(b, (shared[a].get(b) ?? 0) + 1);
    shared[b].set(a, (shared[b].get(a) ?? 0) + 1);
  };
  for (let k = 0; k < piece.length; k++) {
    if ((k + 1) % columns) add(piece[k], piece[k + 1]);
    if (k + columns < piece.length) add(piece[k], piece[k + columns]);
  }
  return shared;
}

/** Share of a piece's samples it may leave thin (a corner's tip, a short tail) before the piece counts as a sliver. */
const SLIVER_SHARE = 0.3;
// Rounds of mending the traced lead's faults (most drawings pass within five); a place is mended this many times
// before its piece is glazed away whole, unless the piece is this many minimum areas or more.
const MOST_REPAIRS = 24, MENDS_BEFORE_GLAZING = 3, LARGEST_GLAZED = 8;

/**
 * Glaze each of `pieces` into its neighbour of longest shared border, smallest first, keeping to its own part when a
 * neighbour of that part touches it (the lead where one part covers another stays); one touching no other glass is
 * dropped. A piece both gives and takes at most once a call, so merges never chain within it.
 */
function glaze(label: Int32Array, piece: Int32Array, labels: readonly number[], pieces: readonly number[], grid: Grid, partOf: (label: number) => string) {
  const samples = new Uint32Array(labels.length);
  for (const p of piece) if (p >= 0) samples[p]++;
  const shared = borders(piece, labels.length, grid), relabel = new Map<number, number>(), touched = new Set<number>();
  for (const p of pieces.toSorted((x, y) => samples[x] - samples[y])) {
    if (touched.has(p)) continue;
    const part = partOf(labels[p]), kin = [...shared[p]].filter(([other]) => partOf(labels[other]) === part);
    let into = -1, longest = 0;
    for (const [other, length] of kin.length ? kin : shared[p]) if (length > longest) { longest = length; into = other; }
    if (into >= 0 && touched.has(into)) continue;
    relabel.set(p, into < 0 ? -1 : labels[into]);
    touched.add(p);
    if (into >= 0) touched.add(into);
  }
  for (let k = 0; k < label.length; k++) {
    const to = piece[k] >= 0 ? relabel.get(piece[k]) : undefined;
    if (to !== undefined) label[k] = to;
  }
}

/**
 * Each 4-connected run of thin samples, with the piece it borders longest (not its own), or -1 where it borders only
 * the outside: a wedge's tip, or a band along one edge, goes whole to that piece, so the cut falls square across it.
 */
function thinRuns(piece: Int32Array, thin: Uint8Array, { columns }: Grid) {
  const run = new Int32Array(piece.length).fill(-1), into: number[] = [];
  for (let start = 0; start < piece.length; start++) {
    if (!thin[start] || run[start] >= 0) continue;
    const id = into.length, own = piece[start], flood = [start], border = new Map<number, number>();
    run[start] = id;
    for (let head = 0; head < flood.length; head++) {
      const k = flood[head], x = k % columns;
      for (const n of [x > 0 ? k - 1 : -2, x + 1 < columns ? k + 1 : -2, k - columns, k + columns]) {
        const other = n === -2 || n < 0 || n >= piece.length ? -1 : piece[n];
        if (other === own) {
          if (thin[n] && run[n] < 0) { run[n] = id; flood.push(n); }
        } else if (other >= 0) border.set(other, (border.get(other) ?? 0) + 1);
      }
    }
    let best = -1, longest = 0;
    for (const [other, length] of border) if (length > longest) { longest = length; best = other; }
    into.push(best);
  }
  return { run, into };
}

/**
 * Outside enclosed by glass and under `fewest` samples (a pinhole a pinch or a mend left) takes the glass round it.
 * Whether any did.
 */
function fillHoles(label: Int32Array, grid: Grid, fewest: number) {
  const { columns, rows } = grid, seen = new Uint8Array(label.length);
  let filled = false;
  for (let start = 0; start < label.length; start++) {
    if (label[start] !== -1 || seen[start]) continue;
    const flood = [start];
    let edge = false;
    seen[start] = 1;
    for (let head = 0; head < flood.length; head++) {
      const k = flood[head], x = k % columns, y = Math.floor(k / columns);
      if (x === 0 || y === 0 || x === columns - 1 || y === rows - 1) edge = true;
      for (const n of [x > 0 ? k - 1 : -1, x + 1 < columns ? k + 1 : -1, k - columns, k + columns]) {
        if (n < 0 || n >= label.length || seen[n] || label[n] !== -1) continue;
        seen[n] = 1;
        flood.push(n);
      }
    }
    if (edge || flood.length >= fewest) continue;
    for (const k of flood) label[k] = HOLE;
    filled = true;
  }
  if (filled) spread(label, HOLE, grid, () => -1);
  return filled;
}

/**
 * Settle the glass toward the minimum: round by round, each piece under `minArea`, or a sliver (mostly thin), is
 * glazed away; then each thin run in a sound piece goes to the piece it borders longest, and the slivers that leaves
 * are glazed in turn. Returns the pieces; lookPaneMap repairs what the traced lead still shows.
 */
function settle(label: Int32Array, grid: Grid, cell: number, { minArea, minWidth }: LookPaneMapSettings, partOf: (label: number) => string, cutThin: boolean) {
  for (let cutRuns = cutThin; ;) {
    unpinch(label, grid);
    if (fillHoles(label, grid, Math.ceil(minArea / (cell * cell)))) continue;
    const { piece, labels } = piecesOf(label, grid), thin = thinSamples(piece, grid, cell, minWidth);
    const samples = new Uint32Array(labels.length), thinShare = new Uint32Array(labels.length);
    piece.forEach((p, k) => { if (p >= 0) { samples[p]++; thinShare[p] += thin[k]; } });
    const bad = labels.map((_, p) => p).filter(p => samples[p] * cell * cell < minArea || thinShare[p] > SLIVER_SHARE * samples[p]);
    if (bad.length) { glaze(label, piece, labels, bad, grid, partOf); continue; }
    // Cutting runs again would whittle each wedge into a new wedge; once is the square cut.
    if (!cutRuns || !thin.includes(1)) return { piece, labels };
    cutRuns = false;
    const { run, into } = thinRuns(piece, thin, grid);
    for (let k = 0; k < label.length; k++) if (run[k] >= 0) label[k] = into[run[k]] < 0 ? -1 : labels[into[run[k]]];
  }
}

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
function traceCames(piece: Int32Array, grid: Grid & { readonly x0: number; readonly y0: number; readonly cell: number }) {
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
  const cames: LookCame[] = [];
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
function contractShortCames(cames: readonly LookCame[], joints: readonly StampPoint[], minCame: number) {
  const parent = Int32Array.from(joints, (_, j) => j);
  const root = (j: number): number => (parent[j] === j ? j : (parent[j] = root(parent[j])));
  const short = (came: LookCame) => !came.closed && came.from !== came.to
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
  const kept = cames.flatMap((came): LookCame[] => {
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
function joinThroughJoints(cames: readonly LookCame[], joints: readonly StampPoint[]) {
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
    const joined: LookCame = { points: [...first.points, ...second.points.slice(1)], left: first.left, right: first.right, closed: false, from: first.from, to: second.to };
    live = live.filter((_, c) => c !== at[0] && c !== at[1]);
    live.push(joined);
  }
  const used = [...new Set(live.flatMap(came => (came.closed ? [] : [came.from, came.to])))].toSorted((x, y) => x - y);
  const renumber = new Map(used.map((j, i) => [j, i]));
  return {
    cames: live.map((came): LookCame => (came.closed ? came : Object.assign({}, came, { from: renumber.get(came.from)!, to: renumber.get(came.to)! }))),
    joints: used.map(j => joints[j]),
  };
}

/** Each piece's rings, chained from the cames on its border, each walked with the piece on its left. */
function pieceRings(cames: readonly LookCame[], count: number) {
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

/**
 * The window `subject` shows in this drawing: its covered samples glazed with the panes `settings.paneOf` cuts, small
 * and thin pieces glazed into their neighbours, the lead network between them, and each piece's outline on it.
 */
export function lookPaneMap(subject: Subject, settings: LookPaneMapSettings): LookPaneMap {
  const surface = subject.surface;
  if (!surface?.projector) throw new Error(`pane map: ${subject.id} has no surface projector to address its samples on`);
  const { layout, part } = surface, { columns, x0, y0, cell } = layout, parts = [...subject.parts.keys()];
  const panes: LookSurfacePane[] = [], keys = new Map<string, number>(), label = new Int32Array(part.length).fill(-1);
  const paneId = (pane: LookSurfacePane) => {
    let id = keys.get(pane.key);
    if (id === undefined) { id = panes.length; keys.set(pane.key, id); panes.push(pane); }
    return id;
  };
  for (let k = 0; k < part.length; k++) {
    if (part[k] < 0) continue;
    const address = surface.projector.addressAt({ x: x0 + k % columns * cell, y: y0 + Math.floor(k / columns) * cell });
    // A projector addresses every covered sample (SubjectSurfaceProjector); one that misses one leaves it to its pane.
    const of = address && settings.paneOf(address);
    // Surface turned edge-on shows as a sliver of whatever pane it is cut into: it takes the pane beside it instead.
    label[k] = of?.kind === 'pane' && Math.abs(surface.normals[3 * k + 2]) >= GRAZING ? paneId(of) : PAINTED;
  }
  spread(label, PAINTED, layout, (k) => {
    const owner = parts[part[k]] ?? '';
    return paneId({ kind: 'pane', key: JSON.stringify([subject.id, owner, 'painted island', k]), part: owner, seed: k });
  });
  closeGaps(label, layout, cell, settings.minWidth);
  const seen = new Map<string, number>(), partOf = (id: number) => panes[id].part;
  for (let repair = 0; ; repair++) {
    const { piece, labels } = settle(label, layout, cell, settings, partOf, repair === 0);
    const traced = traceCames(piece, layout), { cames, joints } = contractShortCames(traced.cames, traced.joints, settings.minCame);
    const rings = pieceRings(cames, labels.length), samples = new Uint32Array(labels.length);
    for (const p of piece) if (p >= 0) samples[p]++;
    const map: LookPaneMap = { pieces: labels.map((pane, p) => ({ pane: panes[pane], area: samples[p] * cell * cell, rings: rings[p] })), cames, joints };
    // The check's own faults steer the repair, so the lead lookPaneMap hands back is the lead it passes.
    if (repair === MOST_REPAIRS || !mend(label, piece, labels, map, settings, layout, seen, partOf)) return map;
  }
}

/**
 * Mend the glass where `map` breaks `rules`. A narrow place first loses its thin run, as settle cuts one; each round
 * it comes back (`seen` counts them) a wider disc of the narrow piece goes to its neighbour; then the piece goes. So
 * does a small piece, or the smaller side of a faulty came. Whether anything changed.
 */
function mend(label: Int32Array, piece: Int32Array, labels: readonly number[], map: LookPaneMap, rules: LookLeadRules, layout: SubjectSampleLayout, seen: Map<string, number>, partOf: (label: number) => string) {
  const { minArea, minWidth } = rules, faults = lookLeadFaults(map, rules), narrows = lookLeadNarrows(map, rules);
  const { columns, rows, x0, y0, cell } = layout, whole = new Set<number>(), reach = Math.ceil(minWidth / cell);
  const thinCut = thinRuns(piece, thinSamples(piece, layout, cell, minWidth), layout), cut = new Set<number>();
  const runNear = (ci: number, cj: number) => {
    for (let j = cj - reach; j <= cj + reach; j++) for (let i = ci - reach; i <= ci + reach; i++) {
      const r = i >= 0 && j >= 0 && i < columns && j < rows ? thinCut.run[j * columns + i] : -1;
      if (r >= 0) return r;
    }
    return -1;
  };
  let changed = false;
  const met = new Set<string>();
  for (const { site, piece: own } of narrows) {
    const ci = Math.round((site.x - x0) / cell), cj = Math.round((site.y - y0) / cell);
    // A neck that comes back after it was cut is a whole piece too narrow to keep.
    const key = `${Math.round(site.x / (3 * minWidth))},${Math.round(site.y / (3 * minWidth))}`, times = (seen.get(key) ?? 0) + 1;
    met.add(key);
    // Glazing a big piece whole would swallow a part's worth of panes; past that size the check reports the place.
    if (times > MENDS_BEFORE_GLAZING) { if (own >= 0 && map.pieces[own].area < LARGEST_GLAZED * minArea) whole.add(own); continue; }
    // First, cut square across the thin run there, as settle does; each time a place comes back, a wider disc.
    const run = times === 1 ? runNear(ci, cj) : -1;
    if (run >= 0) {
      if (cut.has(run)) continue;
      cut.add(run);
      thinCut.run.forEach((r, k) => { if (r === run) label[k] = thinCut.into[run] < 0 ? -1 : labels[thinCut.into[run]]; });
      changed = true;
      continue;
    }
    const disc: number[] = [], count = new Map<number, number>(), r = reach * times;
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      if ((i - ci) ** 2 + (j - cj) ** 2 > r * r) continue;
      const other = i < 0 || j < 0 || i >= columns || j >= rows ? -1 : piece[j * columns + i];
      if (other === own) disc.push(j * columns + i);
      else count.set(other, (count.get(other) ?? 0) + 1);
    }
    let into: number | undefined, most = 0;
    for (const [other, n] of count) if (n > most) { most = n; into = other; }
    if (into === undefined) continue;
    for (const k of disc) label[k] = into < 0 ? -1 : labels[into];
    changed ||= disc.length > 0;
  }
  // A place counts once a round, however many sites along it the check found.
  for (const key of met) seen.set(key, (seen.get(key) ?? 0) + 1);
  map.pieces.forEach((glass, p) => { if (Math.abs(glass.rings.reduce((sum, ring) => sum + stampRingArea(ring), 0)) < minArea) whole.add(p); });
  const near = (site: StampPoint) => map.cames.find(came => came.points.some(q => Math.hypot(q.x - site.x, q.y - site.y) < cell));
  for (const site of [...faults.fragment, ...faults.crossing, ...faults.stub, ...faults.falseJoint, ...faults.separatesNothing]) {
    const sides = [near(site)?.left ?? -1, near(site)?.right ?? -1].filter(p => p >= 0);
    // A came's sides are pieces: glazing the smaller one away removes the came.
    if (sides.length) whole.add(sides.reduce((x, y) => (map.pieces[x].area <= map.pieces[y].area ? x : y)));
  }
  if (whole.size) glaze(label, piece, labels, [...whole], layout, partOf);
  return changed || whole.size > 0;
}
