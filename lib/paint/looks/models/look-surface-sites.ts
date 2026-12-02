import type { Clip } from '#lib/paint/document/models/painting-document.ts';
import type { SubjectSurfaceAddress, SurfaceEvidence } from '#lib/paint/subject/models/subject-evidence.ts';
import { subjectSurfaceOwnerKey, subjectSurfaceShows, type SubjectSurfaceStroke } from '#lib/paint/subject-painting/models/subject-surface-strokes.ts';
import { stampRasterIndex, type StampRaster } from '#lib/paint/painting/models/stamp-raster.ts';
import type { StampPoint } from '#lib/paint/painting/models/stamp-region.ts';
import { hashRandom } from '#lib/picture/motion/models/random.ts';
import { lookSurfaceFillClips, lookStrokeFootprints, type LookSurfaceFootprint } from './look-surface-footprints.ts';

type MaterialSite = StampPoint & { readonly i: number; readonly j: number; readonly slot: string };
export type LookSurfaceSite = MaterialSite & { readonly fill: { readonly kind: 'repair' | 'revealed'; readonly clip: Clip } };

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
  const owners = new Map<string, string>();
  const samples = Array.from(picture.cover, (cover, i) => {
    if (cover < 0.5) return undefined;
    const x = grid.x0 + i % grid.columns * grid.cell, y = grid.y0 + Math.floor(i / grid.columns) * grid.cell;
    const address = surface.projector?.addressAt({ x, y });
    if (!address) return undefined;
    const key = subjectSurfaceOwnerKey(address), owner = owners.get(key) ?? key;
    if (!owners.has(key)) owners.set(key, owner);
    return { x, y, address, owner };
  });
  const made: Samples = { samples, scales: materialScales(samples, grid.columns, grid.cell), seen: new WeakMap() };
  bySurface.set(surface, made);
  return made;
}

type MaterialCell = { pitch: number; points: number[] };
function fillMaterialCell(slot: string, group: MaterialCell, samples: readonly (Sample | undefined)[], pixelArea: number, step: number) {
  // A sliver contributes its projected share of a site. A stretched cell can carry several sites.
  const count = Math.min(group.points.length, Math.floor(group.points.length * pixelArea / step ** 2 + hashRandom(slot, 'area'))), sites: MaterialSite[] = [];
  if (!count) return sites;
  let points = group.points;
  if (count > 1) {
    const first = samples[points[0]]!.address.rest, lo = [...first], hi = [...first];
    for (const k of points) samples[k]!.address.rest.forEach((v, j) => { lo[j] = Math.min(lo[j], v); hi[j] = Math.max(hi[j], v); });
    const spans = hi.map((v, j) => v - lo[j]), axis = spans.indexOf(Math.max(...spans));
    points = points.toSorted((a, b) => samples[a]!.address.rest[axis] - samples[b]!.address.rest[axis]);
  }
  for (let n = 0; n < count; n++) {
    const key = `${slot}/${n}`, jitter = [0, 1, 2].map(axis => hashRandom(key, axis));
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
    const { x, y } = samples[closest]!;
    sites.push({ x, y, slot: key, i: Math.floor(jitter[0] * 2 ** 32), j: Math.floor(jitter[1] * 2 ** 32) });
  }
  return sites;
}

export type LookSurfaceFill = {
  readonly step: number;
  readonly banks: ReadonlyMap<number, { picture: StampRaster; surface?: SurfaceEvidence }>;
  readonly birthFor: (address: SubjectSurfaceAddress) => number;
  readonly repairs: ReadonlyMap<number, readonly SubjectSurfaceStroke[]>;
  readonly held: readonly LookSurfaceFootprint[];
  readonly currentBirth?: number;
  /** After laying survivors, propose only where the look still measures a canvas error, including previously seen material. */
  readonly needsPaint?: (point: StampPoint) => boolean;
  readonly earlierFills?: { readonly picture: StampRaster; readonly regions: Int32Array };
};

/** Propose page-density sites on revealed material and rejected footprints. Apply each site's fill.clip to confine its deposit
 * to the proposed patch and frontmost owner. isFlat selects ordinary page sites. Pass fillRegions to the next pass as earlierFills to refine those patches on the same raster.
 */
export function lookSurfaceSites(picture: StampRaster, surface: SurfaceEvidence, { step, banks, birthFor, repairs, held, currentBirth, earlierFills, needsPaint }: LookSurfaceFill) {
  const { samples, seen, scales } = surfaceSamples(picture, surface), { grid } = picture;
  let recordCount = 0;
  const births = new Map(Array.from(banks, ([index, bank]) => {
    const home = index === currentBirth ? surface : bank.surface;
    const original = home && surfaceSamples(bank.picture, home);
    let mask = home && seen.get(home);
    if (home && !mask) {
      mask = Uint8Array.from(samples, s => Number(!!s && (surface === home || subjectSurfaceShows(home, s.address))));
      seen.set(home, mask);
    }
    const rejected = repairs.get(index), offset = recordCount;
    recordCount += rejected?.length ?? 0;
    return [index, { home, mask, offset, scales: original?.scales, contains: rejected?.length ? lookStrokeFootprints(rejected, step) : undefined }];
  }));
  const sites: LookSurfaceSite[] = [];
  const isFlat = ({ x, y }: StampPoint) => {
    const k = stampRasterIndex(picture, x, y);
    return k >= 0 && !samples[k] && picture.cover[k] >= 0.5;
  };
  const soleBirth = births.size === 1 ? births.values().next().value : undefined;
  const cells = new Map<string, MaterialCell>(), regions = new Int32Array(samples.length).fill(-1);
  const prior = earlierFills?.picture === picture ? earlierFills.regions : undefined;
  const heldPaint = !needsPaint && (repairs.size || prior) ? lookStrokeFootprints(held, step) : undefined;
  let revealedPixels = 0, repairPixels = 0;
  for (const [k, sample] of samples.entries()) {
    if (!sample || (needsPaint && !needsPaint(sample))) continue;
    const { address, owner } = sample, birth = soleBirth ?? births.get(birthFor(address));
    if (birth?.mask?.[k]) {
      const page = birth.contains && birth.home?.projector?.project(address);
      const record = page && birth.contains?.(page, owner);
      const earlier = prior?.[k] ?? -1;
      if ((!needsPaint && !record && earlier < 0) || heldPaint?.(sample, owner)) continue;
      // Reserve one label for residual paint on seen material outside every repair footprint.
      regions[k] = record ? birth.offset + record : recordCount + 2 + earlier;
      repairPixels++;
    } else {
      regions[k] = 0;
      revealedPixels++;
    }
    // Quantise the fallback pitch for a piece absent from the birth. A single isolated sample has no measurable derivative.
    const measured = scales.get(owner) ?? address.extent / grid.cell;
    const units = birth?.scales?.get(owner) ?? 2 ** (Math.round(2 * Math.log2(measured)) / 2);
    const pitch = step * units;
    const slot = JSON.stringify([owner, step, units, Number(regions[k] > 0), ...address.rest.map(v => Math.floor(v / pitch))]);
    const group = cells.get(slot);
    if (group) group.points.push(k);
    else cells.set(slot, { pitch, points: [k] });
  }
  const clipAt = lookSurfaceFillClips(regions, samples, grid);
  for (const [slot, group] of cells) for (const site of fillMaterialCell(slot, group, samples, grid.cell ** 2, step)) {
    const k = Math.round((site.y - grid.y0) / grid.cell) * grid.columns + Math.round((site.x - grid.x0) / grid.cell);
    sites.push({ ...site, fill: { kind: regions[k] > 0 ? 'repair' : 'revealed', clip: clipAt(k) } });
  }
  // A held intermediate pass can cover a patch without correcting all of its finer detail.
  const cumulative = prior ? regions.map((region, k) => region < 0 && prior[k] >= 0 ? recordCount + 2 + prior[k] : region) : regions;
  return { sites, isFlat, revealedPixels, repairPixels, fillRegions: { picture, regions: cumulative } };
}
