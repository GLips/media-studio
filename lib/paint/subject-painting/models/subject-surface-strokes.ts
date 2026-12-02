// Each path point follows its own piece. The brush sees one path, including the crossing between pieces.
import type { Clip, DirectApplication, StrokeGeometry, StrokePoint } from '#lib/paint/document/models/painting-document.ts';
import { stampGridContours, type StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import type { SubjectSurfaceAddress, SubjectSurfaceProjector, SurfaceEvidence } from '#lib/paint/subject/models/subject-evidence.ts';

type Stroke = DirectApplication & StrokeGeometry;
type BoundPoint = { readonly point: StrokePoint; readonly address: SubjectSurfaceAddress | undefined };

export type SubjectSurfaceStroke = {
  readonly application: Stroke;
  readonly centre: SubjectSurfaceAddress;
  readonly paths: readonly (readonly BoundPoint[])[];
  readonly owners: readonly string[];
  readonly contacts: readonly SubjectSurfaceAddress[];
  readonly birth: SurfaceEvidence;
};

/** Stable identity of the material side that owns a surface contact, as listed in a bound stroke's owners. */
export const subjectSurfaceOwnerKey = (a: SubjectSurfaceAddress) => JSON.stringify([a.subject, a.part, a.piece, a.side]);
const sameOwner = (a: SubjectSurfaceAddress | undefined, b: SubjectSurfaceAddress | undefined) =>
  a === b || (!!a && !!b && a.subject === b.subject && a.part === b.part && a.piece === b.piece && a.side === b.side);

function between(a: StrokePoint, b: StrokePoint, t: number): StrokePoint {
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y),
    ...(a.scale !== undefined || b.scale !== undefined ? { scale: (1 - t) * (a.scale ?? 1) + t * (b.scale ?? 1) } : {}),
    ...(a.pressure !== undefined || b.pressure !== undefined ? { pressure: (1 - t) * (a.pressure ?? 1) + t * (b.pressure ?? 1) } : {}) };
}

function bindPath(path: readonly StrokePoint[], source: SubjectSurfaceProjector, cell: number, radius: number, contacts: SubjectSurfaceAddress[]) {
  const bound: BoundPoint[] = [];
  for (let i = 0; i < path.length; i++) {
    const end = path[i], start = path[i - 1] ?? end;
    let previous = bound.at(-1)?.address;
    const length = Math.hypot(end.x - start.x, end.y - start.y), steps = Math.max(1, Math.ceil(length / (cell / 2)));
    for (let j = 1; j <= steps; j++) {
      const p = j === steps ? end : between(start, end, j / steps), address = source.addressAt(p);
      if (i && !sameOwner(previous, address)) {
        let lo = (j - 1) / steps, hi = j / steps;
        for (let k = 0; k < 22; k++) {
          const t = (lo + hi) / 2;
          if (sameOwner(previous, source.addressAt(between(start, end, t)))) lo = t;
          else hi = t;
        }
        // The outgoing side owns the seam. When it opens onto paper, retain the last observed surface point.
        const seam = between(start, end, address ? hi : lo);
        bound.push({ point: seam, address: source.addressAt(seam) });
      }
      previous = address;
      if (j === steps) bound.push({ point: end, address });
      if (!address) continue;
      contacts.push(address);
      if (length && (j === steps || j % Math.max(1, Math.ceil(radius / cell)) === 0)) {
        for (const sign of [-1, 1]) {
          const side = source.addressAt({ x: p.x + sign * radius * (end.y - start.y) / length, y: p.y - sign * radius * (end.x - start.x) / length });
          if (side && sameOwner(side, address)) contacts.push(side);
        }
      }
    }
  }
  return bound;
}

/** Bind one direct stroke at its birth. Supply the look's centre and, optionally, its brush contact radius in px.
 * A producer opts in with addressAt and project on SurfaceEvidence. An unowned centre calls for the ordinary planner.
 */
export function bindSubjectSurfaceStroke(application: Stroke, birth: SurfaceEvidence, centre: StampPoint, radius = application.diameterPx / 2): SubjectSurfaceStroke | undefined {
  const source = birth.projector, address = source?.addressAt(centre);
  if (!source || !address) return undefined;
  const contacts: SubjectSurfaceAddress[] = [];
  const paths = application.subpaths.map(path => bindPath(path, source, birth.layout.cell, radius, contacts));
  const owners = new Set<string>();
  for (const path of paths) for (const p of path) if (p.address) owners.add(subjectSurfaceOwnerKey(p.address));
  if (!owners.size) return undefined;
  return { application, birth, centre: address, paths, contacts, owners: [...owners].toSorted() };
}

type OwnerSamples = { indices: number[]; left: number; right: number; top: number; bottom: number };

function ownerRegions(surface: SurfaceEvidence) {
  const groups = new Map<string, OwnerSamples>(), clips = new Map<string, Clip | null>();
  const { layout: { x0, y0, cell, columns }, projector } = surface;
  if (projector) for (let k = 0; k < surface.part.length; k++) {
    if (surface.part[k] < 0 || surface.coverage[k] <= 0) continue;
    const i = k % columns, j = Math.floor(k / columns), address = projector.addressAt({ x: x0 + i * cell, y: y0 + j * cell });
    if (!address || (projector.project(address)?.facing ?? 0) <= 0) continue;
    const key = subjectSurfaceOwnerKey(address), group = groups.get(key);
    if (!group) { groups.set(key, { indices: [k], left: i, right: i, top: j, bottom: j }); continue; }
    group.indices.push(k);
    group.left = Math.min(i, group.left); group.right = Math.max(i, group.right);
    group.top = Math.min(j, group.top); group.bottom = Math.max(j, group.bottom);
  }
  return { clips, get(owners: readonly string[]) {
    const key = JSON.stringify(owners);
    if (clips.has(key)) return clips.get(key);
    const seen = owners.flatMap(owner => groups.get(owner) ?? []);
    if (!seen.length) { clips.set(key, null); return null; }
    const left = Math.min(...seen.map(g => g.left)) - 1, top = Math.min(...seen.map(g => g.top)) - 1;
    const w = Math.max(...seen.map(g => g.right)) - left + 2, h = Math.max(...seen.map(g => g.bottom)) - top + 2;
    const values = new Float32Array(w * h);
    for (const group of seen) for (const k of group.indices) values[(Math.floor(k / columns) - top) * w + k % columns - left] = 1;
    const rings = stampGridContours({ x0: x0 + left * cell, y0: y0 + top * cell, cell, columns: w, rows: h, values }, 0.5);
    const clip: Clip = { region: { kind: 'polygon', rings } };
    clips.set(key, clip);
    return clip;
  } };
}

const regions = new WeakMap<SurfaceEvidence, ReturnType<typeof ownerRegions>>();
export const subjectSurfaceClipCount = (surface: SurfaceEvidence) => regions.get(surface)?.clips.size ?? 0;

/** Is this material point frontmost at its projected position in the given pose? */
export function subjectSurfaceShows(surface: SurfaceEvidence, address: SubjectSurfaceAddress) {
  const projector = surface.projector, page = projector?.project(address);
  if (!projector || !page || page.facing <= 0) return false;
  const winner = projector.addressAt(page);
  return !!winner && sameOwner(winner, address) && Math.hypot(...address.rest.map((v, i) => v - winner.rest[i])) <= Math.max(1e-6, address.extent) * 2e-5;
}

function coveredStroke(stroke: SubjectSurfaceStroke, projector: SubjectSurfaceProjector, matches?: (point: StampPoint) => boolean) {
  let folded = false, changed = false;
  for (const address of stroke.contacts) {
    const page = projector.project(address);
    if (!page) continue;
    const winner = projector.addressAt(page);
    if (!winner) continue;
    const same = sameOwner(winner, address);
    if (!same && (stroke.owners.length === 1 || !stroke.owners.includes(subjectSurfaceOwnerKey(winner)))) continue;
    const front = projector.project(winner);
    if (!front) continue;
    if (page.facing > 0 && page.depth - front.depth <= Math.max(1e-4, Math.abs(front.depth) * 1e-6)) {
      if (same && matches && !changed && !matches(page)) changed = true;
      continue;
    }
    if (!same) return 'crossing';
    folded = true;
    if (stroke.owners.length === 1) break;
  }
  if (folded) return 'fold';
  return changed ? 'appearance' : undefined;
}

function posedPath(path: readonly BoundPoint[], projector: SubjectSurfaceProjector, fallback: SubjectSurfaceAddress, source: SubjectSurfaceProjector) {
  const placed = path.map(p => p.address && projector.project(p.address));
  if (placed.some((p, i) => !p && path[i].address)) return undefined;
  const from = source.project(fallback), to = projector.project(fallback);
  if (!from || !to) return undefined;
  return path.map(({ point }, i) => {
    const p = placed[i];
    if (p) return { ...point, x: p.x, y: p.y };
    // Bare-paper control points carry spacing only. Move them with the nearest bound point; the owner clip excludes the gap.
    let near = -1, distance = Infinity;
    placed.forEach((q, j) => {
      const d = Math.hypot(path[j].point.x - point.x, path[j].point.y - point.y);
      if (q && d < distance) { distance = d; near = j; }
    });
    const old = path[near]?.point ?? from, next = placed[near] ?? to;
    return { ...point, x: point.x + next.x - old.x, y: point.y + next.y - old.y };
  });
}

export type SubjectSurfaceStrokeResult = { kind: 'visible'; application: Stroke } | { kind: 'hidden' | 'fold' | 'crossing' | 'appearance' | 'unavailable' };

/** Reproject through the shared owner region. Supply matches to compare the birth pigment to the current
 * page reference at the look's tolerance. Changed visible contacts, folds and bound-owner crossings request local repair.
 */
export function projectSubjectSurfaceStroke(stroke: SubjectSurfaceStroke, surface: SurfaceEvidence, clips: readonly Clip[] = [], matches?: (point: StampPoint) => boolean): SubjectSurfaceStrokeResult {
  const projector = surface.projector, source = stroke.birth.projector;
  if (!projector || !source) return { kind: 'unavailable' };
  let masks = regions.get(surface);
  if (!masks) { masks = ownerRegions(surface); regions.set(surface, masks); }
  const clip = masks.get(stroke.owners);
  if (!clip) return { kind: 'hidden' };
  const home = surface === stroke.birth;
  const cover = home ? undefined : coveredStroke(stroke, projector, matches);
  if (cover) return { kind: cover };
  const subpaths = [];
  for (const path of stroke.paths) {
    const posed = home ? path.map(p => p.point) : posedPath(path, projector, stroke.centre, source);
    if (!posed) return { kind: 'unavailable' };
    subpaths.push(posed);
  }
  return { kind: 'visible', application: { ...stroke.application, subpaths, clips: [clip, ...clips] } };
}
