import { subjectMaskSignedDistance } from '#lib/paint/subject/models/subject-three-raster.ts';
import type { Clip } from '#lib/paint/document/models/painting-document.ts';
import type { SubjectSurfaceAddress, SurfaceEvidence } from '#lib/paint/subject/models/subject-evidence.ts';
import { subjectSurfaceOwnerKey, subjectSurfaceShows, type SubjectSurfaceStroke } from '#lib/paint/subject-painting/models/subject-surface-strokes.ts';
import { stampRasterIndex, type StampRaster } from '#lib/paint/painting/models/stamp-raster.ts';
import type { StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import { hashRandom } from '#lib/picture/motion/models/random.ts';
import { techniqueSurfaceFillClips, techniqueStrokeFootprints, type TechniqueSurfaceFootprint } from './technique-surface-footprints.ts';

const surfaces = new WeakMap<StampRaster, SurfaceEvidence>();

/** The surface a reference paints on. For a still, its covered pixels form one sheet in picture-local coordinates. */
export function techniquePictureSurface(picture: StampRaster, evidence?: SurfaceEvidence): SurfaceEvidence {
  if (evidence?.projector) return evidence;
  const saved = surfaces.get(picture);
  if (saved) return saved;
  const { grid, cover } = picture, size = cover.length, extent = grid.cell * Math.max(grid.columns, grid.rows);
  const normals = new Float32Array(3 * size), restPosition = new Float32Array(3 * size);
  for (let k = 0; k < size; k++) {
    normals[k * 3 + 2] = 1;
    restPosition[k * 3] = k % grid.columns * grid.cell;
    restPosition[k * 3 + 1] = Math.floor(k / grid.columns) * grid.cell;
  }
  const inside = Uint8Array.from(cover, c => Number(c >= 0.5));
  const surface: SurfaceEvidence = { layout: grid, convention: 'view-x-right-y-down-z-toward-viewer',
    normals, restPosition, coverage: inside.some(Boolean) ? subjectMaskSignedDistance(grid, inside) : new Float32Array(size).fill(-extent), depth: new Float32Array(size), part: Int16Array.from(cover, c => c >= 0.5 ? 0 : -1),
    projector: { addressAt({ x, y }): SubjectSurfaceAddress | undefined {
      const at = stampRasterIndex(picture, x, y);
      if (at < 0 || cover[at] < 0.5) return undefined;
      return { subject: 'picture', part: 'sheet', piece: 'paper', side: 1, rest: [x - grid.x0, y - grid.y0, 0], extent, coordinates: [] };
    }, project(address) {
      if (address.subject === 'picture' && address.part === 'sheet' && address.piece === 'paper' && address.side === 1)
        return { x: grid.x0 + address.rest[0], y: grid.y0 + address.rest[1], depth: 0, facing: 1 };
      return undefined;
    } } };
  surfaces.set(picture, surface);
  return surface;
}

type MaterialSite = StampPoint & { readonly i: number; readonly j: number; readonly slot: string; readonly address: SubjectSurfaceAddress };
/** A projected material slot. i and j are independent seed words for the generation. */
export type TechniqueSurfaceSite = MaterialSite & { readonly fill?: { readonly kind: 'repair' | 'revealed'; readonly clip: Clip } };

type Sample = { x: number; y: number; address: SubjectSurfaceAddress; owner: string };
type Samples = { samples: (Sample | undefined)[]; scales: Map<string, number>; seen: WeakMap<SurfaceEvidence, Uint8Array> };
const sampleCache = new WeakMap<StampRaster, WeakMap<SurfaceEvidence, Samples>>();

/** Median linear rest units per page pixel from neighbouring material samples. On one-cell strips use the along-strip derivative. */
function materialScales(samples: readonly (Sample | undefined)[], columns: number, cell: number) {
  const pieces = new Map<string, { areas: number[]; edges: number[] }>();
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i];
    if (!p) continue;
    let group = pieces.get(p.owner);
    if (!group) { group = { areas: [], edges: [] }; pieces.set(p.owner, group); }
    const east = (i + 1) % columns ? samples[i + 1] : undefined, south = samples[i + columns];
    const a = p.address.rest;
    const right = east?.owner === p.owner ? east.address.rest : undefined, down = south?.owner === p.owner ? south.address.rest : undefined;
    if (right && down) {
      const dx = right[0] - a[0], dy = right[1] - a[1], dz = right[2] - a[2];
      const ex = down[0] - a[0], ey = down[1] - a[1], ez = down[2] - a[2];
      const area = Math.hypot(dy * ez - dz * ey, dz * ex - dx * ez, dx * ey - dy * ex);
      if (area > 0) group.areas.push(Math.sqrt(area) / cell);
    } else {
      const q = right ?? down;
      if (q) {
        const length = Math.hypot(q[0] - a[0], q[1] - a[1], q[2] - a[2]);
        if (length > 0) group.edges.push(length / cell);
      }
    }
  }
  const scales = new Map<string, number>();
  for (const [owner, { areas, edges }] of pieces) {
    const values = areas.length ? areas : edges;
    if (values.length) scales.set(owner, values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]);
  }
  return scales;
}

function surfaceSamples(picture: StampRaster, surface: SurfaceEvidence) {
  const bySurface = sampleCache.get(picture) ?? new WeakMap<SurfaceEvidence, Samples>();
  sampleCache.set(picture, bySurface);
  const cached = bySurface.get(surface);
  if (cached) return cached;
  const { grid } = picture;
  const samples = Array.from(picture.cover, (cover, i) => {
    if (cover < 0.5) return undefined;
    const x = grid.x0 + i % grid.columns * grid.cell, y = grid.y0 + Math.floor(i / grid.columns) * grid.cell;
    const address = surface.projector?.addressAt({ x, y });
    if (!address) return undefined;
    return { x, y, address, owner: subjectSurfaceOwnerKey(address) };
  });
  const made: Samples = { samples, scales: materialScales(samples, grid.columns, grid.cell), seen: new WeakMap() };
  bySurface.set(surface, made);
  return made;
}

const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Locate the slot within its nearest sample using the two local material tangents. The winner owns half a raster cell each way. */
function slotContact(k: number, pitch: number, jitter: number[], samples: readonly (Sample | undefined)[], surface: SurfaceEvidence, picture: StampRaster) {
  const p = samples[k]!, { columns, cell } = picture.grid;
  const east = (k + 1) % columns ? samples[k + 1] : undefined, south = samples[k + columns];
  if (east?.owner !== p.owner || south?.owner !== p.owner) return p;
  const rest = p.address.rest, u = east.address.rest.map((v, j) => v - rest[j]), v = south.address.rest.map((n, j) => n - rest[j]);
  const delta = rest.map((n, j) => (Math.floor(n / pitch) + jitter[j]) * pitch - n);
  const uu = dot(u, u), vv = dot(v, v), uv = dot(u, v), det = uu * vv - uv * uv;
  if (det <= 1e-10 * uu * vv) return p;
  const du = dot(delta, u), dv = dot(delta, v), clamp = (d: number) => cell * Math.max(-0.49, Math.min(0.49, d / det));
  const dx = clamp(vv * du - uv * dv), dy = clamp(uu * dv - uv * du);
  const fraction = Math.min(1, 0.49 * cell / (Math.abs(dx) + Math.abs(dy)));
  const page = { x: p.x + fraction * dx, y: p.y + fraction * dy }, address = surface.projector!.addressAt(page);
  return address && subjectSurfaceOwnerKey(address) === p.owner ? { ...page, address } : p;
}

type MaterialCell = { wanted: boolean; slot: string; generation: string; pitch: number; points: number[] };
function fillMaterialCell(slot: string, group: MaterialCell, samples: readonly (Sample | undefined)[], picture: StampRaster, surface: SurfaceEvidence, step: number) {
  // A sliver contributes its projected share of a site. A stretched cell can carry several sites.
  const count = Math.min(group.points.length, Math.floor(group.points.length * picture.grid.cell ** 2 / step ** 2 + hashRandom(slot, group.generation, 'area'))), sites: MaterialSite[] = [];
  if (!count) return sites;
  let points = group.points;
  if (count > 1) {
    const first = samples[points[0]]!.address.rest, lo = [...first], hi = [...first];
    for (const k of points) samples[k]!.address.rest.forEach((v, j) => { lo[j] = Math.min(lo[j], v); hi[j] = Math.max(hi[j], v); });
    const spans = hi.map((v, j) => v - lo[j]), axis = spans.indexOf(Math.max(...spans));
    points = points.toSorted((a, b) => samples[a]!.address.rest[axis] - samples[b]!.address.rest[axis]);
  }
  for (let n = 0; n < count; n++) {
    const key = `${slot}/${n}`, noise = [0, 1, 2].map(axis => hashRandom(axis, key, group.generation));
    const jitter = noise.map((value, axis) => 0.75 * hashRandom(axis, key) + 0.25 * value);
    let closest = -1, best = Infinity;
    // Equal-area strips along the cell's longest material axis keep multiple sites apart without a quadratic search.
    const end = Math.floor((n + 1) * points.length / count);
    for (let i = Math.floor(n * points.length / count); i < end; i++) {
      const k = points[i];
      const distance = samples[k]!.address.rest.reduce((sum, v, j) => {
        const u = v / group.pitch;
        return sum + (u - Math.floor(u) - jitter[j]) ** 2;
      }, 0);
      if (distance < best) { best = distance; closest = k; }
    }
    const { x, y, address } = slotContact(closest, group.pitch, jitter, samples, surface, picture);
    sites.push({ x, y, address, slot: key, i: Math.floor(noise[0] * 2 ** 32), j: Math.floor(noise[1] * 2 ** 32) });
  }
  return sites;
}

export type TechniqueSurfaceFill = {
  readonly banks: ReadonlyMap<number, { picture: StampRaster; surface: SurfaceEvidence; generation: string }>;
  readonly birthFor: (address: SubjectSurfaceAddress) => number;
  readonly repairs: ReadonlyMap<number, readonly SubjectSurfaceStroke[]>;
  readonly held: readonly TechniqueSurfaceFootprint[];
  readonly currentBirth?: number;
  readonly earlierFills?: { readonly picture: StampRaster; readonly regions: Int32Array };
};

/** Deal material-addressed sites at about one per step² page pixels. A birth takes all visible material.
 * For corrections supply the selected births and retired footprints. Use the returned fill clip on each correction.
 * Generation seeds spacing jitter and brush variation. A plain picture supplies its own local rest frame.
 */
export function techniqueSurfaceSites(picture: StampRaster, evidence: SurfaceEvidence | undefined,
  { step, generation, fill, needsPaint }: { step: number; generation: string; fill?: TechniqueSurfaceFill; needsPaint?: (point: StampPoint) => boolean }) {
  if (!(step > 0 && Number.isFinite(step))) throw new Error('material sites need a positive finite page step');
  const surface = techniquePictureSurface(picture, evidence);
  const { samples, seen, scales } = surfaceSamples(picture, surface), { grid } = picture;
  let recordCount = 0;
  const births = new Map(Array.from(fill?.banks ?? [], ([index, bank]) => {
    const home = index === fill?.currentBirth ? surface : bank.surface;
    const original = surfaceSamples(bank.picture, home);
    let mask = seen.get(home);
    if (!mask) {
      mask = Uint8Array.from(samples, s => Number(!!s && (surface === home || subjectSurfaceShows(home, s.address))));
      seen.set(home, mask);
    }
    const rejected = fill?.repairs.get(index), offset = recordCount;
    recordCount += rejected?.length ?? 0;
    return [index, { home, mask, offset, generation: bank.generation, scales: original.scales, contains: rejected?.length ? techniqueStrokeFootprints(rejected, step) : undefined }];
  }));
  const sites: TechniqueSurfaceSite[] = [];
  const soleBirth = births.size === 1 ? births.values().next().value : undefined;
  const cells = new Map<string, MaterialCell>(), regions = new Int32Array(samples.length).fill(-1);
  const prior = fill?.earlierFills?.picture === picture ? fill.earlierFills.regions : undefined;
  const heldPaint = fill && !needsPaint && (fill.repairs.size || prior) ? techniqueStrokeFootprints(fill.held, step) : undefined;
  let revealedPixels = 0, repairPixels = 0;
  for (const [k, sample] of samples.entries()) {
    if (!sample) continue;
    const { address, owner } = sample, birth = soleBirth ?? (fill && births.get(fill.birthFor(address)));
    if (!needsPaint || needsPaint(sample)) {
      if (birth?.mask[k]) {
        const page = birth.contains && birth.home.projector?.project(address);
        const record = page && birth.contains?.(page, owner), earlier = prior?.[k] ?? -1;
        if ((needsPaint || record || earlier >= 0) && !heldPaint?.(sample, owner)) {
          regions[k] = record ? birth.offset + record : recordCount + 2 + earlier;
          repairPixels++;
        }
      } else {
        regions[k] = 0;
        revealedPixels++;
      }
    }
    // Quantise the fallback pitch for a piece absent from the birth. A single isolated sample has no measurable derivative.
    const measured = scales.get(owner) ?? address.extent / grid.cell;
    const units = 2 ** (Math.round(4 * Math.log2(birth?.scales?.get(owner) ?? measured)) / 4);
    const pitch = step * units;
    const slot = JSON.stringify([owner, step, units, ...address.rest.map(v => Math.floor(v / pitch))]);
    const epoch = birth?.generation ?? generation, key = epoch + '|' + slot;
    const group = cells.get(key);
    if (group) { group.points.push(k); group.wanted ||= regions[k] >= 0; }
    else cells.set(key, { wanted: regions[k] >= 0, slot, generation: epoch, pitch, points: [k] });
  }
  const clipAt = fill && techniqueSurfaceFillClips(regions, samples, grid);
  for (const group of cells.values()) {
    if (!group.wanted) continue;
    for (const site of fillMaterialCell(group.slot, group, samples, picture, surface, step)) {
      const k = Math.round((site.y - grid.y0) / grid.cell) * grid.columns + Math.round((site.x - grid.x0) / grid.cell);
      if (regions[k] < 0) continue;
      sites.push(clipAt ? { ...site, fill: { kind: regions[k] > 0 ? 'repair' : 'revealed', clip: clipAt(k) } } : site);
    }
  }
  // A held intermediate pass can cover a patch without correcting all of its finer detail.
  const cumulative = prior ? regions.map((region, k) => region < 0 && prior[k] >= 0 ? recordCount + 2 + prior[k] : region) : regions;
  return { sites, revealedPixels, repairPixels, fillRegions: { picture, regions: cumulative } };
}
