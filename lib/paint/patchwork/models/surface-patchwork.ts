// surface-patchwork.ts: one drawing's patchwork: the subject's patches as this pose shows them, and the borders between
// them. Each covered sample takes its patch from the cut made once at rest (surface-patch-cut.ts); a part ruled
// absorbed takes the patch around it. Settling merges pieces too small or thin to cut into their neighbours. The
// borders are the boundaries between what's left, traced as one planar network, then mended against the patchwork
// check's own faults until it passes; a patchwork mending can't clear is refused, never handed back. Each piece's
// outline is chained from its own borders, so pieces and borders share every edge.
import { stampRingArea, type StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import type { Subject } from '#lib/paint/subject/models/subject.ts';
import type { SubjectSampleLayout, SubjectSurfaceAddress } from '#lib/paint/subject/models/subject-evidence.ts';
import { checkPatchwork, patchworkFaults, patchworkNarrows, type PatchworkMinimums } from './patchwork-check.ts';
import { mergeCloseJunctions, patchworkPieceRings, tracePatchworkBorders, type PatchworkBorder } from './patchwork-borders.ts';
import type { SurfacePatchOf, SurfacePatch } from './surface-patch-cut.ts';
import { randomSeedFromKey } from '#lib/picture/motion/models/random.ts';

/**
 * `cut` (surfacePatchCut) says which patch each address lies in. `regionPatches`: region features (a bar's stripes)
 * that are patches of their own, each splitting the patches beneath it along its edge; every other region lies on its
 * patch. The minimums are those checkPatchwork holds the patchwork to.
 */
export type SurfacePatchworkSettings = PatchworkMinimums & {
  readonly cut: (address: SubjectSurfaceAddress) => SurfacePatchOf;
  readonly regionPatches?: readonly string[];
  /** The view normal's z under which surface is too far edge-on to show a patch of its own; the patch beside takes it. */
  readonly grazingNormalZ: number;
  /** When set (px), gaps outside the subject narrower than this between covered samples are filled; left out, they stay. */
  readonly closeGapsUnder?: number;
};

/**
 * A piece as this drawing shows it: its patch, and its outline as rings read even-odd. One patch split by an occluder
 * shows as several pieces, each held to the minimum size on its own.
 */
export type PatchworkPiece = { readonly patch: SurfacePatch; readonly area: number; readonly rings: readonly (readonly StampPoint[])[] };

/**
 * `mergedInto`: each patch this drawing merged away, by key, with the patch it went into; the next drawing of the
 * shot carries those merges (surfacePatchwork's `before`).
 */
export type Patchwork = PatchworkNetwork & { readonly mergedInto: ReadonlyMap<string, SurfacePatch> };
/** A drawing's pieces and the borders between them, as the check judges them. */
export type PatchworkNetwork = { readonly pieces: readonly PatchworkPiece[]; readonly borders: readonly PatchworkBorder[]; readonly junctions: readonly StampPoint[] };

const ABSORBED = -2, HOLE = -3;
// A merge the drawing before made holds until the patch shows this many minimum areas: a piece hovering at the minimum
// would otherwise be merged in one drawing and its own the next, and its borders flicker as the subject moves.
const CARRIED_MERGE_BAND = 4;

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
 * Outside the subject, a gap narrower than `under` between covered samples (a slot between a bar and the slate, a
 * notch at an armpit) takes the nearer side's patch, for a patchwork whose borders either side of a hair of nothing
 * would read as one. `within` limits it to a disc of samples round a centre. Whether any closed.
 */
function closeGaps(label: Int32Array, { columns, rows }: Grid, cell: number, under: number, within?: { readonly i: number; readonly j: number; readonly radius: number }) {
  const before = label.slice(), steps = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;
  const at = (i: number, j: number) => (i >= 0 && j >= 0 && i < columns && j < rows ? before[j * columns + i] : -1);
  const box = within ? { i0: Math.max(0, within.i - within.radius), i1: Math.min(columns - 1, within.i + within.radius), j0: Math.max(0, within.j - within.radius), j1: Math.min(rows - 1, within.j + within.radius) } : { i0: 0, i1: columns - 1, j0: 0, j1: rows - 1 };
  let closed = false;
  for (let j = box.j0; j <= box.j1; j++) for (let i = box.i0; i <= box.i1; i++) {
    const k = j * columns + i;
    if (before[k] >= 0 || (within && (i - within.i) ** 2 + (j - within.j) ** 2 > within.radius ** 2)) continue;
    for (const [di, dj] of steps) {
      const reach = Math.ceil(under / (cell * Math.hypot(di, dj)));
      let ahead = 0, behind = 0;
      while (ahead < reach && at(i + (ahead + 1) * di, j + (ahead + 1) * dj) < 0) ahead++;
      while (behind < reach && at(i - (behind + 1) * di, j - (behind + 1) * dj) < 0) behind++;
      const front = at(i + (ahead + 1) * di, j + (ahead + 1) * dj), back = at(i - (behind + 1) * di, j - (behind + 1) * dj);
      if (front < 0 || back < 0 || (ahead + behind + 1) * cell * Math.hypot(di, dj) >= under) continue;
      label[k] = ahead <= behind ? front : back;
      closed = true;
      break;
    }
  }
  return closed;
}

/**
 * Where a label touches itself only diagonally across a 2 × 2 block, two borders would kiss at a point. Each pinch is
 * resolved by taking a piece's samples away, never adding them (a pinched corner goes to a neighbour, or the outside), so the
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
 * Samples no disc `minWidth` across fits over within their piece: slivers, tails and necks, too thin to
 * cut (a morphological opening's leftovers). A piece too thin anywhere is all of them.
 */
function thinSamples(piece: Int32Array, grid: Grid, cell: number, minWidth: number) {
  const { columns, rows } = grid, other = (i: number, j: number, p: number) => i < 0 || j < 0 || i >= columns || j >= rows || piece[j * columns + i] !== p;
  const reach = chamfer(Float64Array.from(piece, (p, k) => {
    const i = k % columns, j = Math.floor(k / columns);
    return p >= 0 && (other(i - 1, j, p) || other(i + 1, j, p) || other(i, j - 1, p) || other(i, j + 1, p)) ? 1 : Infinity;
  }), piece, grid);
  // A run of n samples reaches ⌈n/2⌉ at its middle, so a centre reaching `radius` is the middle of one a sample wider
  // than minWidth, the margin smoothing its borders takes; whatever lies within its disc is thick.
  const radius = Math.ceil((minWidth / cell + 1) / 2);
  const fromCentre = chamfer(Float64Array.from(reach, r => (r >= radius ? 0 : Infinity)), piece, grid);
  // Every corner of a piece is narrower than any disc at its tip. Where three pieces (or two and the outside) meet,
  // that narrowing is the junction's, not the piece's, so only samples away from junctions count as thin.
  const junction = new Float64Array(piece.length).fill(Infinity);
  for (let j = 0; j + 1 < rows; j++) for (let i = 0; i + 1 < columns; i++) {
    const block = [j * columns + i, j * columns + i + 1, (j + 1) * columns + i, (j + 1) * columns + i + 1];
    if (new Set(block.map(k => piece[k])).size >= 3) for (const k of block) junction[k] = 0;
  }
  const fromJunction = chamfer(junction, new Int32Array(piece.length), grid);
  return Uint8Array.from(piece, (p, k) => Number(p >= 0 && fromCentre[k] > radius - 1 && fromJunction[k] > 2 * radius));
}

/** How many sample sides each piece shares with each other piece. */
function sharedSides(piece: Int32Array, count: number, { columns }: Grid) {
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
// Rounds of mending the traced borders' faults (most drawings pass within five); a place is mended this many times
// before its piece is merged away whole, unless it is a neck's piece of this many minimum areas or more.
const MOST_REPAIRS = 24, MENDS_BEFORE_MERGING = 3, LARGEST_MERGED = 8;

/**
 * Merge each of `pieces` into its heir: the neighbour of longest shared border, smallest first, keeping to its own part
 * when a neighbour of that part touches it (the border where one part covers another stays); one touching no other
 * piece is dropped. A piece both gives and takes at most once a call, so merges never chain within it.
 */
function mergePieces(label: Int32Array, piece: Int32Array, labels: readonly number[], pieces: readonly number[], grid: Grid, partOf: (label: number) => string) {
  const samples = new Uint32Array(labels.length);
  for (const p of piece) if (p >= 0) samples[p]++;
  const shared = sharedSides(piece, labels.length, grid), relabel = new Map<number, number>(), touched = new Set<number>();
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
    const id = into.length, own = piece[start], flood = [start], shared = new Map<number, number>();
    run[start] = id;
    for (let head = 0; head < flood.length; head++) {
      const k = flood[head], x = k % columns;
      for (const n of [x > 0 ? k - 1 : -2, x + 1 < columns ? k + 1 : -2, k - columns, k + columns]) {
        const other = n === -2 || n < 0 || n >= piece.length ? -1 : piece[n];
        if (other === own) {
          if (thin[n] && run[n] < 0) { run[n] = id; flood.push(n); }
        } else if (other >= 0) shared.set(other, (shared.get(other) ?? 0) + 1);
      }
    }
    let best = -1, longest = 0;
    for (const [other, length] of shared) if (length > longest) { longest = length; best = other; }
    into.push(best);
  }
  return { run, into };
}

/**
 * Outside enclosed by pieces and under `fewest` samples (a pinhole a pinch or a mend left) takes the piece round it.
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
 * Settle the pieces toward the minimum: round by round, each piece under `minArea`, or a sliver (mostly thin), is
 * merged away; then each thin run in a sound piece goes to the piece it borders longest, and the slivers that leaves
 * are merged in turn. Returns the pieces; surfacePatchwork repairs what the traced borders still show.
 */
function settle(label: Int32Array, grid: Grid, cell: number, { minArea, minWidth }: SurfacePatchworkSettings, partOf: (label: number) => string, cutThin: boolean) {
  for (let cutRuns = cutThin; ;) {
    unpinch(label, grid);
    if (fillHoles(label, grid, Math.ceil(minArea / (cell * cell)))) continue;
    const { piece, labels } = piecesOf(label, grid), thin = thinSamples(piece, grid, cell, minWidth);
    const samples = new Uint32Array(labels.length), thinShare = new Uint32Array(labels.length);
    piece.forEach((p, k) => { if (p >= 0) { samples[p]++; thinShare[p] += thin[k]; } });
    const bad = labels.map((_, p) => p).filter(p => samples[p] * cell * cell < minArea || thinShare[p] > SLIVER_SHARE * samples[p]);
    if (bad.length) { mergePieces(label, piece, labels, bad, grid, partOf); continue; }
    // Cutting runs again would whittle each wedge into a new wedge; once is the square cut.
    if (!cutRuns || !thin.includes(1)) return { piece, labels };
    cutRuns = false;
    const { run, into } = thinRuns(piece, thin, grid);
    // A run with only background beside it stays: cut to the outside, a cord would drop out of the drawing.
    for (let k = 0; k < label.length; k++) if (run[k] >= 0 && into[run[k]] >= 0) label[k] = labels[into[run[k]]];
  }
}

/** The samples of `layout` inside `rings`, read even-odd, as a scanline fills them. */
function areaMask(rings: readonly (readonly StampPoint[])[], { columns, rows, x0, y0, cell }: SubjectSampleLayout) {
  const inside = new Uint8Array(columns * rows);
  for (let j = 0; j < rows; j++) {
    const y = y0 + j * cell, crossings: number[] = [];
    for (const ring of rings) ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      if ((a.y <= y) !== (b.y <= y)) crossings.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y));
    });
    crossings.sort((p, q) => p - q);
    for (let c = 0; c + 1 < crossings.length; c += 2) {
      for (let i = Math.max(0, Math.ceil((crossings[c] - x0) / cell)); i < columns && x0 + i * cell < crossings[c + 1]; i++) inside[j * columns + i] = 1;
    }
  }
  return inside;
}

/**
 * The patchwork `subject` shows in this drawing: its samples labelled by `settings.cut`, small and thin pieces merged
 * into neighbours, the borders between them, each piece's outline. Throws (checkPatchwork) rather than break the
 * minimums. `before`: the drawing before's patchwork, whose merges this one keeps (CARRIED_MERGE_BAND).
 */
export function surfacePatchwork(subject: Subject, settings: SurfacePatchworkSettings, before?: Patchwork): Patchwork {
  const surface = subject.surface;
  if (!surface?.projector) throw new Error(`patchwork: ${subject.id} has no surface projector to address its samples on`);
  const { layout, part } = surface, { columns, x0, y0, cell } = layout, parts = [...subject.parts.keys()];
  const patches: SurfacePatch[] = [], keys = new Map<string, number>(), label = new Int32Array(part.length).fill(-1);
  const patchId = (patch: SurfacePatch) => {
    let id = keys.get(patch.key);
    if (id === undefined) { id = patches.length; keys.set(patch.key, id); patches.push(patch); }
    return id;
  };
  const regions = (settings.regionPatches ?? []).flatMap((id) => {
    const feature = [...subject.features.values()].find(f => f.id === id);
    if (feature?.kind !== 'region') throw new Error(`patchwork: ${subject.id} has no region feature '${id}' to cut as a patch`);
    return feature.visibility.kind === 'visible' ? [{ id, inside: areaMask(feature.visibility.geometry.rings, layout) }] : [];
  });
  for (let k = 0; k < part.length; k++) {
    if (part[k] < 0) continue;
    const address = surface.projector.addressAt({ x: x0 + k % columns * cell, y: y0 + Math.floor(k / columns) * cell });
    // A projector addresses every covered sample (SubjectSurfaceProjector); one that misses one leaves it to its patch.
    const of = address && settings.cut(address);
    // Surface turned edge-on shows as a sliver of whatever patch it is cut into: it takes the patch beside it instead.
    if (of?.kind !== 'patch' || Math.abs(surface.normals[3 * k + 2]) < settings.grazingNormalZ) { label[k] = ABSORBED; continue; }
    const region = regions.findLast(({ inside }) => inside[k]);
    label[k] = patchId(region ? { ...of, key: JSON.stringify([of.key, region.id]), seed: randomSeedFromKey(`${of.seed}|${region.id}`), region: region.id } : of);
  }
  spread(label, ABSORBED, layout, (k) => {
    const owner = parts[part[k]] ?? '';
    // Keyed by its part alone, as nothing else names it the same from drawing to drawing, so its patch holds still.
    const key = JSON.stringify([subject.id, owner, 'painted island']);
    return patchId({ kind: 'patch', key, part: owner, seed: randomSeedFromKey(key) });
  });
  if (settings.closeGapsUnder !== undefined) closeGaps(label, layout, cell, settings.closeGapsUnder);
  const cutLabel = label.slice();
  if (before) carryMerges(label, layout, CARRIED_MERGE_BAND * settings.minArea / (cell * cell), (id) => before.mergedInto.get(patches[id].key), patchId);
  const seen = new Map<string, number>(), partOf = (id: number) => patches[id].part;
  for (let repair = 0; ; repair++) {
    const { piece, labels } = settle(label, layout, cell, settings, partOf, repair === 0);
    const traced = tracePatchworkBorders(piece, layout), { borders, junctions } = mergeCloseJunctions(traced.borders, traced.junctions, settings.minBorder);
    const rings = patchworkPieceRings(borders, labels.length), samples = new Uint32Array(labels.length);
    for (const p of piece) if (p >= 0) samples[p]++;
    const map = { pieces: labels.map((patch, p) => ({ patch: patches[patch], area: samples[p] * cell * cell, rings: rings[p] })), borders, junctions };
    // The check's own faults steer the repair; whatever they can't clear, the check refuses.
    if (repair === MOST_REPAIRS || !mend(label, piece, labels, map, settings, layout, seen, partOf)) {
      checkPatchwork(map, settings, subject.id);
      return { ...map, mergedInto: mergesOf(cutLabel, piece, labels, patches) };
    }
  }
}

/**
 * Each piece of a patch `into` names goes into a piece of that patch it touches while it covers fewer than `under`
 * samples, as the drawing before merged it: whole pieces, judged before any of this drawing's merges.
 */
function carryMerges(label: Int32Array, grid: Grid, under: number, into: (id: number) => SurfacePatch | undefined, patchId: (patch: SurfacePatch) => number) {
  const { piece, labels } = piecesOf(label, grid), samples = new Uint32Array(labels.length);
  for (const p of piece) if (p >= 0) samples[p]++;
  const shared = sharedSides(piece, labels.length, grid);
  const to = labels.map((own, p) => {
    const patch = into(own), target = patch && patchId(patch);
    // Only into a piece of that patch it touches: one parted from it would take its patch and keep its own borders.
    return target !== undefined && samples[p] < under && [...shared[p].keys()].some(other => labels[other] === target) ? target : own;
  });
  for (let k = 0; k < piece.length; k++) if (piece[k] >= 0) label[k] = to[piece[k]];
}

/** Each patch whose samples mostly ended in another patch's piece, with that patch: the merges this drawing made. */
function mergesOf(cutLabel: Int32Array, piece: Int32Array, labels: readonly number[], patches: readonly SurfacePatch[]) {
  const votes = new Map<number, Map<number, number>>();
  for (let k = 0; k < cutLabel.length; k++) {
    if (cutLabel[k] < 0) continue;
    const ended = piece[k] < 0 ? -1 : labels[piece[k]], tally = votes.get(cutLabel[k]) ?? new Map<number, number>();
    votes.set(cutLabel[k], tally.set(ended, (tally.get(ended) ?? 0) + 1));
  }
  const merged = new Map<string, SurfacePatch>();
  for (const [own, tally] of votes) {
    let most = 0, ended = -1;
    for (const [id, count] of tally) if (count > most) { most = count; ended = id; }
    // A patch mostly lost to the outside went into no patch another drawing could merge it into.
    if (ended >= 0 && ended !== own) merged.set(patches[own].key, patches[ended]);
  }
  return merged;
}

/**
 * Grow piece `own`, of `patch`, into the outside by `steps` samples within a disc: a thin piece with only background beside it
 * thickens toward minWidth there, as glass cut for a cord is cut wider than the painted line.
 */
function widen(label: Int32Array, piece: Int32Array, own: number, patch: number, { columns, rows }: Grid, within: { readonly i: number; readonly j: number; readonly radius: number }, steps: number) {
  // Only samples the piece still holds: an earlier mend this round may have given some to a neighbour.
  let front = new Set<number>();
  for (let k = 0; k < piece.length; k++) if (piece[k] === own && label[k] === patch) front.add(k);
  for (let step = 0; step < steps; step++) {
    const next = new Set<number>();
    for (const k of front) {
      const i = k % columns, j = Math.floor(k / columns);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj, n = b * columns + a;
        if (a < 0 || b < 0 || a >= columns || b >= rows || label[n] !== -1 || (a - within.i) ** 2 + (b - within.j) ** 2 > within.radius ** 2) continue;
        label[n] = patch;
        next.add(n);
      }
    }
    front = next;
  }
}

/**
 * Mend the pieces where `map` breaks `minimums`. A narrow place first loses its thin run to a neighbour; each round it
 * comes back (`seen` counts them) a wider disc goes to one, or with only background beside it the piece widens; then
 * the piece goes. A faulty border's smaller side starts at the disc; a small piece goes at once.
 */
function mend(label: Int32Array, piece: Int32Array, labels: readonly number[], map: PatchworkNetwork, minimums: PatchworkMinimums, layout: SubjectSampleLayout, seen: Map<string, number>, partOf: (label: number) => string) {
  const { minArea, minWidth } = minimums, faults = patchworkFaults(map, minimums), narrows = patchworkNarrows(map, minimums);
  const { columns, rows, x0, y0, cell } = layout, whole = new Set<number>(), reach = Math.ceil(minWidth / cell);
  const thinCut = thinRuns(piece, thinSamples(piece, layout, cell, minWidth), layout), cut = new Set<number>();
  const runNear = (ci: number, cj: number) => {
    for (let j = cj - reach; j <= cj + reach; j++) for (let i = ci - reach; i <= ci + reach; i++) {
      const r = i >= 0 && j >= 0 && i < columns && j < rows ? thinCut.run[j * columns + i] : -1;
      if (r >= 0) return r;
    }
    return -1;
  };
  const near = (site: StampPoint) => map.borders.find(border => border.points.some(q => Math.hypot(q.x - site.x, q.y - site.y) < cell));
  // A border's sides are pieces: the smaller one gives way, a disc at the fault and at last whole, removing the border.
  const faulted = [...faults.shortBorder, ...faults.crossing, ...faults.deadEnd, ...faults.idleJunction, ...faults.selfBorder].flatMap((site) => {
    const sides = [near(site)?.left ?? -1, near(site)?.right ?? -1].filter(p => p >= 0);
    return sides.length ? [{ site, piece: sides.reduce((x, y) => (map.pieces[x].area <= map.pieces[y].area ? x : y)), fault: true }] : [];
  });
  let changed = false;
  const met = new Set<string>();
  for (const { site, piece: own, fault } of [...narrows.map(narrow => Object.assign(narrow, { fault: false })), ...faulted]) {
    const ci = Math.round((site.x - x0) / cell), cj = Math.round((site.y - y0) / cell);
    // A neck or fault that comes back after it was mended is a whole piece too narrow or too crowded to keep.
    const key = `${fault ? 'fault' : 'neck'} ${Math.round(site.x / (3 * minWidth))},${Math.round(site.y / (3 * minWidth))}`, times = (seen.get(key) ?? 0) + 1;
    met.add(key);
    // Merging a big piece whole would swallow a part's worth of patches; past that size the check reports a neck. A
    // fault has no such out: its piece goes whatever its size.
    if (times > MENDS_BEFORE_MERGING) { if (own >= 0 && (fault || map.pieces[own].area < LARGEST_MERGED * minArea)) whole.add(own); continue; }
    // The place escalates next round even if this one moves nothing, so the loop runs on to the merge.
    changed = true;
    const r = reach * times;
    // A neck of the outside closes across its width alone. A disc of glass there, or a cut through the thin piece
    // beside it, would fill the opening it narrows (a cord loop's eye) or cut the cord, in one drawing and not the next.
    if (own < 0) {
      closeGaps(label, layout, cell, minWidth + cell * times, { i: ci, j: cj, radius: r });
      continue;
    }
    // First, cut square across the thin run there, as settle does; each time a place comes back, a wider disc.
    const run = times === 1 && !fault ? runNear(ci, cj) : -1;
    if (run >= 0 && thinCut.into[run] >= 0) {
      if (cut.has(run)) continue;
      cut.add(run);
      thinCut.run.forEach((at, k) => { if (at === run) label[k] = labels[thinCut.into[run]]; });
      changed = true;
      continue;
    }
    const disc: number[] = [], count = new Map<number, number>();
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      if ((i - ci) ** 2 + (j - cj) ** 2 > r * r) continue;
      const other = i < 0 || j < 0 || i >= columns || j >= rows ? -1 : piece[j * columns + i];
      if (other === own) disc.push(j * columns + i);
      else count.set(other, (count.get(other) ?? 0) + 1);
    }
    let into: number | undefined, most = 0;
    // Glass gives way to a neighbouring piece, never to the outside: that would drop detail the subject shows (a cord).
    for (const [other, n] of count) if (n > most && other >= 0) { most = n; into = other; }
    if (into !== undefined) for (const k of disc) label[k] = labels[into];
    // A fault is no matter of width: it waits for its whole merge. A neck widens a quarter of minWidth a side each round
    // it comes back: all at once overshoots, and the glass crowds the gaps beside it into necks of their own.
    else if (!fault) widen(label, piece, own, labels[own], layout, { i: ci, j: cj, radius: r }, Math.ceil(minWidth / (4 * cell)));
  }
  // A place counts once a round, however many sites along it the check found.
  for (const key of met) seen.set(key, (seen.get(key) ?? 0) + 1);
  map.pieces.forEach((shown, p) => { if (Math.abs(shown.rings.reduce((sum, ring) => sum + stampRingArea(ring), 0)) < minArea) whole.add(p); });
  if (whole.size) mergePieces(label, piece, labels, [...whole], layout, partOf);
  return changed || whole.size > 0;
}
