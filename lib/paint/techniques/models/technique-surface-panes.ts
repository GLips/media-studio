// technique-surface-panes.ts: a subject's surface cut into panes once, on the model at rest, as a glazier cuts a cartoon.
// Each piece splits at its sharp creases into facets (a box's faces), and each facet into about one pane per `area`
// rest units², by seeded k-means over area samples. A pane is every point nearer its seed than any other seed of its
// facet, so which pane an address lies in is a pure function of its rest position: the same in every pose and
// whatever order drawings are made in.

import type { SubjectRestPiece, SubjectSurfaceAddress, SurfaceEvidence } from '#lib/paint/subject/models/subject-evidence.ts';
import { randomSeedFromKey, seededRandom } from '#lib/picture/motion/models/random.ts';

/**
 * How a part is glazed: `cut` into panes of about `area` rest units² each, `whole` (one pane for all of it, however
 * many meshes and corners it spans, as a face pane that expressions are painted on), or `painted` onto the pane around
 * it, never leaded (detail too small to cut).
 */
export type TechniquePaneRule = { readonly kind: 'cut'; readonly area: number } | { readonly kind: 'whole' } | { readonly kind: 'painted' };

/**
 * `seed` deals the cut; `rule` glazes each part by id. `creaseDeg`: the angle between neighbouring triangles past which
 * a piece's surface turns a corner and its panes stop there, 40° when left out.
 */
export type TechniquePaneCutSettings = { readonly seed: string; readonly rule: (part: string) => TechniquePaneRule; readonly creaseDeg?: number };

/**
 * The pane an address lies in: `key` names it across drawings, `seed` a stable 32-bit word for its glass's texture.
 * `feature`: the region (a stripe) whose glass this is, cut from the part's pane beneath it (TechniquePaneMapSettings).
 */
export type TechniqueSurfacePane = { readonly kind: 'pane'; readonly key: string; readonly part: string; readonly seed: number; readonly feature?: string };
export type TechniquePaneOf = TechniqueSurfacePane | { readonly kind: 'painted'; readonly part: string };

type FacetCut = { readonly seeds: Float64Array; readonly panes: readonly TechniqueSurfacePane[] };
type PieceCut = { readonly rest: Float32Array; readonly facetOf: Int32Array; readonly facets: readonly FacetCut[] };

// Samples per pane for k-means, and the bounds on a facet's samples.
const SAMPLES_PER_PANE = 40, LEAST_SAMPLES = 48, MOST_SAMPLES = 4000, LLOYD_ROUNDS = 12;

/** Each triangle's normal and area at rest; a degenerate triangle's normal is 0. */
function restTriangles({ positions, corners }: SubjectRestPiece) {
  const count = Math.floor(corners.length / 3), normals = new Float64Array(3 * count), areas = new Float64Array(count);
  for (let t = 0; t < count; t++) {
    const [a, b, c] = [corners[3 * t], corners[3 * t + 1], corners[3 * t + 2]].map(v => 3 * v);
    const u = [0, 1, 2].map(k => positions[b + k] - positions[a + k]), v = [0, 1, 2].map(k => positions[c + k] - positions[a + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], length = Math.hypot(...n);
    areas[t] = length / 2;
    if (length > 0) for (let k = 0; k < 3; k++) normals[3 * t + k] = n[k] / length;
  }
  return { count, normals, areas };
}

/** Triangles joined across shared edges (by welded position) where the surface turns less than `crease`. */
function facetsOf(piece: SubjectRestPiece, normals: Float64Array, areas: Float64Array, count: number, creaseDeg: number) {
  const { positions, corners } = piece;
  let extent = 0;
  for (let k = 0; k < positions.length; k++) extent = Math.max(extent, Math.abs(positions[k]));
  // Meshes split vertices along seams for their normals or uvs; one point in space is one vertex here.
  const quantum = Math.max(extent, 1e-12) * 1e-6, welded = new Map<string, number>();
  const weld = (v: number) => {
    const key = `${Math.round(positions[3 * v] / quantum)},${Math.round(positions[3 * v + 1] / quantum)},${Math.round(positions[3 * v + 2] / quantum)}`;
    let id = welded.get(key);
    if (id === undefined) { id = welded.size; welded.set(key, id); }
    return id;
  };
  const parent = Int32Array.from({ length: count }, (_, t) => t);
  const root = (t: number): number => (parent[t] === t ? t : (parent[t] = root(parent[t])));
  const join = (s: number, t: number) => {
    const a = root(s), b = root(t);
    // The lower triangle index roots its facet, so facets number the same whatever order edges are met in.
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
  };
  const flat = Math.cos(creaseDeg * Math.PI / 180), edges = new Map<string, number>();
  for (let t = 0; t < count; t++) {
    const ids = [weld(corners[3 * t]), weld(corners[3 * t + 1]), weld(corners[3 * t + 2])];
    for (let e = 0; e < 3; e++) {
      const p = ids[e], q = ids[(e + 1) % 3], key = p < q ? `${p},${q}` : `${q},${p}`, other = edges.get(key);
      if (other === undefined) { edges.set(key, t); continue; }
      const turn = normals[3 * t] * normals[3 * other] + normals[3 * t + 1] * normals[3 * other + 1] + normals[3 * t + 2] * normals[3 * other + 2];
      // A degenerate triangle has no normal of its own: it joins whatever it touches.
      if (turn >= flat || !areas[t] || !areas[other]) join(t, other);
    }
  }
  const facetOf = new Int32Array(count), roots = new Map<number, number>(), members: number[][] = [];
  for (let t = 0; t < count; t++) {
    const r = root(t);
    let facet = roots.get(r);
    if (facet === undefined) { facet = members.length; roots.set(r, facet); members.push([]); }
    facetOf[t] = facet;
    members[facet].push(t);
  }
  return { facetOf, members };
}

const distance2 = (points: Float64Array, i: number, seeds: Float64Array, s: number) =>
  (points[3 * i] - seeds[3 * s]) ** 2 + (points[3 * i + 1] - seeds[3 * s + 1]) ** 2 + (points[3 * i + 2] - seeds[3 * s + 2]) ** 2;

/** `n` seeds spread evenly over the facet's triangles: k-means++ then Lloyd rounds on area-weighted samples. */
function facetSeeds(piece: SubjectRestPiece, triangles: readonly number[], areas: Float64Array, n: number, random: () => number) {
  const { positions, corners } = piece, total = triangles.reduce((sum, t) => sum + areas[t], 0);
  const count = Math.min(MOST_SAMPLES, Math.max(LEAST_SAMPLES, SAMPLES_PER_PANE * n)), points = new Float64Array(3 * count);
  let t = 0, reached = areas[triangles[0]];
  // Stratified along the facet's cumulative area, so every triangle gets its share.
  for (let i = 0; i < count; i++) {
    const at = (i + random()) / count * total;
    while (reached < at && t < triangles.length - 1) reached += areas[triangles[++t]];
    let b = random(), c = random();
    if (b + c > 1) { b = 1 - b; c = 1 - c; }
    const [p, q, r] = [0, 1, 2].map(k => 3 * corners[3 * triangles[t] + k]);
    for (let k = 0; k < 3; k++) points[3 * i + k] = (1 - b - c) * positions[p + k] + b * positions[q + k] + c * positions[r + k];
  }
  const seeds = new Float64Array(3 * n), nearest = new Float64Array(count).fill(Infinity);
  const place = (s: number, i: number) => seeds.set(points.subarray(3 * i, 3 * i + 3), 3 * s);
  place(0, Math.floor(random() * count));
  for (let s = 1; s < n; s++) {
    let sum = 0;
    for (let i = 0; i < count; i++) sum += (nearest[i] = Math.min(nearest[i], distance2(points, i, seeds, s - 1)));
    let pick = random() * sum, chosen = count - 1;
    for (let i = 0; i < count; i++) if ((pick -= nearest[i]) <= 0) { chosen = i; break; }
    place(s, chosen);
  }
  const sums = new Float64Array(3 * n), members = new Uint32Array(n);
  for (let round = 0; round < (n > 1 ? LLOYD_ROUNDS : 1); round++) {
    sums.fill(0); members.fill(0);
    for (let i = 0; i < count; i++) {
      const s = nearestSeed(seeds, points[3 * i], points[3 * i + 1], points[3 * i + 2]);
      members[s]++;
      for (let k = 0; k < 3; k++) sums[3 * s + k] += points[3 * i + k];
    }
    // A seed that won no samples stays where it was.
    for (let s = 0; s < n; s++) if (members[s]) for (let k = 0; k < 3; k++) seeds[3 * s + k] = sums[3 * s + k] / members[s];
  }
  return seeds;
}

function nearestSeed(seeds: Float64Array, x: number, y: number, z: number) {
  let best = 0, least = Infinity;
  for (let s = 0; 3 * s < seeds.length; s++) {
    const d = (x - seeds[3 * s]) ** 2 + (y - seeds[3 * s + 1]) ** 2 + (z - seeds[3 * s + 2]) ** 2;
    if (d < least) { least = d; best = s; }
  }
  return best;
}

function cutPiece(subject: string, piece: SubjectRestPiece, area: number, settings: TechniquePaneCutSettings): PieceCut {
  const { count, normals, areas } = restTriangles(piece);
  const { facetOf, members } = facetsOf(piece, normals, areas, count, settings.creaseDeg ?? 40);
  const facets = members.map((triangles, facet): FacetCut => {
    const facetArea = triangles.reduce((sum, t) => sum + areas[t], 0);
    const n = Math.max(1, Math.round(facetArea / area));
    const seeds = facetSeeds(piece, triangles, areas, n, seededRandom(JSON.stringify([settings.seed, subject, piece.piece, facet])));
    const panes = Array.from({ length: n }, (_, s): TechniqueSurfacePane => {
      const key = JSON.stringify([subject, piece.part, piece.piece, facet, s]);
      return { kind: 'pane', key, part: piece.part, seed: randomSeedFromKey(`${settings.seed}|${key}`) };
    });
    return { seeds, panes };
  });
  return { rest: piece.positions, facetOf, facets };
}

// Rest positions are read the same way each drawing, so a piece that holds still matches to well under this.
const REST_TOLERANCE = 1e-5;
const sameRest = (a: Float32Array, b: Float32Array) => a === b || (a.length === b.length && a.every((value, i) => Math.abs(value - b[i]) <= REST_TOLERANCE * Math.max(1, Math.abs(value))));

// Cuts by settings, then by subject and piece: a pose's subject is new each drawing, its pieces and their rest aren't.
const cuts = new WeakMap<TechniquePaneCutSettings, Map<string, PieceCut>>();

/**
 * The pane each address of `surface` lies in, cut once per subject and piece on its rest triangles (the projector's
 * restSurface) under `settings`, and kept for every later pose. A part ruled `painted` has no panes.
 */
export function techniqueSurfacePaneCut(surface: SurfaceEvidence, settings: TechniquePaneCutSettings): (address: SubjectSurfaceAddress) => TechniquePaneOf {
  const rest = new Map((surface.projector?.restSurface?.() ?? []).map(piece => [piece.piece, piece]));
  const known = cuts.get(settings) ?? new Map<string, PieceCut>();
  cuts.set(settings, known);
  const held = new Set<string>();
  return (address) => {
    const rule = settings.rule(address.part);
    if (rule.kind === 'painted') return { kind: 'painted', part: address.part };
    if (rule.kind === 'whole') {
      const key = JSON.stringify([address.subject, address.part]);
      return { kind: 'pane', key, part: address.part, seed: randomSeedFromKey(`${settings.seed}|${key}`) };
    }
    if (!(rule.area > 0 && Number.isFinite(rule.area))) throw new Error(`pane cut of ${address.part}: a pane area is positive and finite`);
    const key = JSON.stringify([address.subject, address.piece]);
    let cut = known.get(key);
    if (!cut || !held.has(key)) {
      const piece = rest.get(address.piece);
      if (!piece) throw new Error(`pane cut: ${address.subject}'s piece ${address.piece} (${address.part}) has no rest triangles; its projector's restSurface leaves it out, so rule it painted`);
      if (!cut) known.set(key, (cut = cutPiece(address.subject, piece, rule.area, settings)));
      // A cut is a function of the rest it was made on: a piece whose rest moves between drawings would reshuffle its panes.
      else if (!sameRest(cut.rest, piece.positions)) throw new Error(`pane cut: ${address.subject}'s piece ${address.piece} (${address.part}) rests elsewhere in this drawing than in the one it was cut on; give a mesh rebuilt per pose a restPosition attribute`);
      held.add(key);
    }
    const triangle = address.coordinates[0] / 3;
    const facet = cut.facets[cut.facetOf[triangle]];
    if (!Number.isInteger(triangle) || !facet) throw new Error(`pane cut: address on ${address.piece} names corner ${address.coordinates[0]}, not one of its triangles`);
    const [x, y, z] = address.rest;
    return facet.panes[nearestSeed(facet.seeds, x, y, z)];
  };
}
