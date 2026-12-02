// Each path point follows its own piece. The brush sees one path, including the crossing between pieces.
import { PAINTING_MAX_SIDE } from '#lib/paint/document/models/painting-document.ts';
import type { Clip, DirectApplication, StrokeGeometry, StrokePoint } from '#lib/paint/document/models/painting-document.ts';
import { stampGridContours, type StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import type { SubjectSurfaceAddress, SubjectSurfaceProjector, SurfaceEvidence } from '#lib/paint/subject/models/subject-evidence.ts';

type Stroke = DirectApplication & StrokeGeometry;
type BoundPoint = { readonly point: StrokePoint; readonly address: SubjectSurfaceAddress | undefined };

export type SubjectSurfaceStroke = {
  readonly application: Stroke;
  readonly centre: SubjectSurfaceAddress;
  readonly radiusPx: number;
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

function bindPath(path: readonly StrokePoint[], addressAt: SubjectSurfaceProjector['addressAt'], cell: number, radius: number, contacts: SubjectSurfaceAddress[]) {
  const bound: BoundPoint[] = [];
  for (let i = 0; i < path.length; i++) {
    const end = path[i], start = path[i - 1] ?? end;
    let previous = bound.at(-1)?.address;
    const length = Math.hypot(end.x - start.x, end.y - start.y), steps = Math.max(1, Math.ceil(length / (cell / 2)));
    for (let j = 1; j <= steps; j++) {
      const p = j === steps ? end : between(start, end, j / steps), address = addressAt(p);
      if (i && !sameOwner(previous, address)) {
        let lo = (j - 1) / steps, hi = j / steps;
        for (let k = 0; k < 22; k++) {
          const t = (lo + hi) / 2;
          if (sameOwner(previous, addressAt(between(start, end, t)))) lo = t;
          else hi = t;
        }
        // The outgoing side owns the seam. When it opens onto paper, retain the last observed surface point.
        const seam = between(start, end, address ? hi : lo);
        bound.push({ point: seam, address: addressAt(seam) });
      }
      previous = address;
      if (j === steps) bound.push({ point: end, address });
      if (!address) continue;
      contacts.push(address);
      if (length && (j === steps || j % Math.max(1, Math.ceil(radius / cell)) === 0)) {
        for (const sign of [-1, 1]) {
          const side = addressAt({ x: p.x + sign * radius * (end.y - start.y) / length, y: p.y - sign * radius * (end.x - start.x) / length });
          if (side && sameOwner(side, address)) contacts.push(side);
        }
      }
    }
  }
  return bound;
}

/** A short end dab can touch the rounded rim with only the side of its nib. Find its nearest supported contact. */
function rimContact(paths: readonly (readonly BoundPoint[])[], addressAt: SubjectSurfaceProjector['addressAt'], radius: number, cell: number) {
  const rings = Math.ceil(radius / (cell / 2));
  for (let r = 1; r <= rings; r++) {
    const distance = radius * r / rings, steps = Math.ceil(2 * Math.PI * distance / (cell / 2));
    for (const path of paths) for (const { point } of path) for (let i = 0; i < steps; i++) {
      const angle = 2 * Math.PI * i / steps;
      const address = addressAt({ x: point.x + distance * Math.cos(angle), y: point.y + distance * Math.sin(angle) });
      if (address) return address;
    }
  }
  return undefined;
}

/** Bind a birth application at its centre and optional contact radius in px. Producers supply addressAt and project.
 * A designated part restricts every contact. Its addressOnPart can pick behind cover, and a path contact can anchor
 * an off-part centre. Without a designated part an unowned centre calls for replanning.
 */
export function bindSubjectSurfaceStroke(application: Stroke, birth: SurfaceEvidence, centre: StampPoint & { readonly part?: string }, radius = application.diameterPx / 2): SubjectSurfaceStroke | undefined {
  const source = birth.projector;
  if (!source) return undefined;
  const { part } = centre;
  const addressAt = (page: StampPoint) => {
    if (part === undefined) return source.addressAt(page);
    const hit = source.addressOnPart ? source.addressOnPart(page, part) : source.addressAt(page);
    return hit?.part === part ? hit : undefined;
  };
  const middle = addressAt(centre);
  if (!middle && part === undefined) return undefined;
  const contacts: SubjectSurfaceAddress[] = [];
  const paths = application.subpaths.map(path => bindPath(path, addressAt, birth.layout.cell, radius, contacts));
  const owners = new Set<string>();
  for (const path of paths) for (const p of path) if (p.address) owners.add(subjectSurfaceOwnerKey(p.address));
  if (part !== undefined && !owners.size) {
    const tip = rimContact(paths, addressAt, radius, birth.layout.cell);
    if (tip) {
      owners.add(subjectSurfaceOwnerKey(tip));
      contacts.push(tip);
    }
  }
  const address = middle ?? contacts[0];
  if (!owners.size || !address) return undefined;
  return { application, birth, centre: address, radiusPx: radius, paths, contacts, owners: [...owners].toSorted() };
}

const flatOwner = 'unbound material';

function ownerRegions(surface: SurfaceEvidence) {
  const groups = new Map<string, { id: number; pixels: number[] }>(), clips = new Map<string, Clip | null>();
  const { layout: { x0, y0, cell, columns, rows }, projector } = surface;
  const width = columns + 2, height = rows + 2, covered = new Float32Array(width * height), winners = new Uint32Array(surface.coverage.length);
  for (let k = 0; k < surface.coverage.length; k++) {
    if (surface.coverage[k] <= 0) continue;
    const i = k % columns, j = Math.floor(k / columns), pixel = (j + 1) * width + i + 1;
    covered[pixel] = 1;
    const address = surface.part[k] >= 0 ? projector?.addressAt({ x: x0 + i * cell, y: y0 + j * cell }) : undefined;
    if (address && (projector?.project(address)?.facing ?? 0) <= 0) continue;
    const key = address ? subjectSurfaceOwnerKey(address) : flatOwner, group = groups.get(key);
    if (group) { group.pixels.push(pixel); winners[k] = group.id; }
    else { const id = groups.size + 1; groups.set(key, { id, pixels: [pixel] }); winners[k] = id; }
  }
  // A uniform tile stays uniform for any union of owners. Marching squares only needs to inspect the mixed tiles.
  const side = 8, tileColumns = Math.ceil(width / side), tileRows = Math.ceil(height / side);
  const uniform = new Int32Array(tileColumns * tileRows).fill(-3);
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const tile = Math.floor(j / side) * tileColumns + Math.floor(i / side);
    const label = covered[j * width + i] ? winners[(j - 1) * columns + i - 1] || -1 : 0;
    if (uniform[tile] === -3) uniform[tile] = label;
    else if (uniform[tile] !== label) uniform[tile] = -2;
  }
  return { clips, get(owners: readonly string[]) {
    const key = JSON.stringify(owners);
    if (clips.has(key)) return clips.get(key);
    if (!owners.includes(flatOwner) && !owners.some(owner => groups.has(owner))) { clips.set(key, null); return null; }
    // Only competing material cuts the tip. Extend the outside ring beyond both the evidence and document.
    const shown = owners.flatMap(owner => groups.get(owner) ?? []);
    const ids = new Set(shown.map(g => g.id));
    const far = Uint8Array.from(uniform, label => {
      if (label === -2) return 0;
      return label === 0 || ids.has(label) ? 2 : 1;
    });
    for (const group of shown) for (const k of group.pixels) covered[k] = 0;
    const holes = stampGridContours({ x0: x0 - cell, y0: y0 - cell, cell, columns: width, rows: height, values: covered }, 0.5,
      { side, columns: tileColumns, rows: tileRows, far });
    for (const group of shown) for (const k of group.pixels) covered[k] = 1;
    const left = Math.min(0, x0) - cell, top = Math.min(0, y0) - cell;
    const right = Math.max(PAINTING_MAX_SIDE, x0 + columns * cell) + cell, bottom = Math.max(PAINTING_MAX_SIDE, y0 + rows * cell) + cell;
    const corners = holes.map(ring => ring.filter((p, i) => {
      const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length];
      return (p.x - a.x) * (b.y - p.y) !== (p.y - a.y) * (b.x - p.x);
    }));
    const outside = [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
    const clip: Clip = { region: { kind: 'polygon', rings: [outside, ...corners] } };
    clips.set(key, clip);
    return clip;
  } };
}

const regions = new WeakMap<SurfaceEvidence, ReturnType<typeof ownerRegions>>();
function surfaceRegions(surface: SurfaceEvidence) {
  let masks = regions.get(surface);
  if (!masks) { masks = ownerRegions(surface); regions.set(surface, masks); }
  return masks;
}

/** Clip replanned flat paint to unowned material and bare paper wherever it overlaps a projected subject. */
export const subjectFlatPaintClip = (surface: SurfaceEvidence) => surfaceRegions(surface).get([flatOwner]);

export const subjectSurfaceClipCount = (surface: SurfaceEvidence) => regions.get(surface)?.clips.size ?? 0;

/** Is this material point frontmost at its projected position in the given pose? */
export function subjectSurfaceShows(surface: SurfaceEvidence, address: SubjectSurfaceAddress) {
  const projector = surface.projector, page = projector?.project(address);
  if (!projector || !page || page.facing <= 0) return false;
  const winner = projector.addressAt(page);
  return !!winner && sameOwner(winner, address) && Math.hypot(...address.rest.map((v, i) => v - winner.rest[i])) <= Math.max(1e-6, address.extent) * 2e-5;
}

type SurfaceReferenceMatches = (birth: StampPoint, current: StampPoint) => boolean;

function coveredStroke(stroke: SubjectSurfaceStroke, projector: SubjectSurfaceProjector, source: SubjectSurfaceProjector, matches?: SurfaceReferenceMatches) {
  const home = projector === source;
  let folded = false, seen = 0, changed = 0;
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
      if (same && matches) {
        const birth = home ? page : source.project(address);
        if (birth) {
          seen++;
          if (!matches(birth, page)) changed++;
        }
      }
      continue;
    }
    if (home) continue;
    if (!same) return 'crossing';
    folded = true;
    if (stroke.owners.length === 1) break;
  }
  if (folded) return 'fold';
  return seen && changed * 4 >= seen ? 'appearance' : undefined;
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

/** Reproject one stroke with its birth, owner and caller clips. matches compares the birth and current references at the
 * same visible material contact. A quarter of contacts outside the look's tolerance requests repair. Births can share one reference raster.
 */
export function projectSubjectSurfaceStroke(stroke: SubjectSurfaceStroke, surface: SurfaceEvidence, clips: readonly Clip[] = [], matches?: SurfaceReferenceMatches): SubjectSurfaceStrokeResult {
  const projector = surface.projector, source = stroke.birth.projector;
  if (!projector || !source) return { kind: 'unavailable' };
  const clip = surfaceRegions(surface).get(stroke.owners);
  if (!clip) return { kind: 'hidden' };
  const home = surface === stroke.birth;
  const cover = home && !matches ? undefined : coveredStroke(stroke, projector, source, matches);
  if (cover && cover !== 'appearance') return { kind: cover };
  const subpaths = [];
  for (const path of stroke.paths) {
    const posed = home ? path.map(p => p.point) : posedPath(path, projector, stroke.centre, source);
    if (!posed) return { kind: 'unavailable' };
    subpaths.push(posed);
  }
  if (cover) return { kind: cover };
  return { kind: 'visible', application: { ...stroke.application, subpaths, clips: [clip, ...new Set([...(stroke.application.clips ?? []), ...clips])] } };
}
