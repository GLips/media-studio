// painting-canvas-estimate.ts: a quick CPU guess at what some layers laid on the paper, for a later pass to compare
// with what it wants there: each stroke a round brush swept along its path in its mix's colour, opaque to its
// opacity cap; each fill its region. A painter refining a picture puts finer marks only where the guess still differs.
//
// A colour is what a full stroke of it dries to over the paper in the medium (paintColorLaid), so a mid red that shows
// its ground reads as it lands. Negative space: no water, granulation, glazing over earlier paint, brush texture, clips
// or reserves. It answers "is this patch roughly the right colour yet", never how the solve will look.

import { paintColorLaid } from '#lib/paint/materials/models/paint-color-laying.ts';
import type { AnyApplication, Charge, Hex, LayerNode, MediumName, MixPart, Region } from './painting-document.ts';
import { paintingFieldMixes } from './painting-mix.ts';
import { paintingRegionRings } from './painting-region-check.ts';
import { stampRasterOf, type StampRaster } from '#lib/paint/painting/models/stamp-raster.ts';
import { stampRingsScan, type StampSampleGrid } from '#lib/paint/painting/models/stamp-region.ts';

const hexRgb = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);

/** A charge's colour as it dries laid thick over `paper` in `medium`, and its opacity; null for a lift or water, which lay no colour. */
function chargeColour(charge: Charge, paper: Hex, medium: MediumName): { rgb: number[]; alpha: number } | null {
  if (charge.kind !== 'paint') return null;
  const partRgb = ({ pigment }: MixPart) => hexRgb(paintColorLaid(typeof pigment === 'string' ? pigment : pigment.overWhite, medium, paper));
  const [{ parts }] = paintingFieldMixes(charge.mix), total = parts.reduce((sum, { amount }) => sum + amount, 0);
  const rgb = [0, 1, 2].map((c) => parts.reduce((sum, part) => sum + partRgb(part)[c] * part.amount, 0) / total);
  return { rgb, alpha: charge.opacityCap ?? 1 };
}

function applicationsOf(node: LayerNode): AnyApplication[] {
  return node.children ? node.children.flatMap(applicationsOf) : (node.washes ?? []).flatMap((wash): readonly AnyApplication[] => wash.applications);
}

/** `layers`' applications in `medium`, laid in order over `paper` on `grid`: paper counts as uncovered, its colour still there. */
export function paintingCanvasEstimate(layers: readonly LayerNode[], grid: StampSampleGrid, paper: Hex, medium: MediumName): StampRaster {
  const [r, g, b] = hexRgb(paper), canvas = stampRasterOf(grid, [r, g, b]), { rgb, cover } = canvas;
  const lay = (at: number, colour: readonly number[], alpha: number) => {
    for (let c = 0; c < 3; c++) rgb[3 * at + c] += (colour[c] - rgb[3 * at + c]) * alpha;
    cover[at] += (1 - cover[at]) * alpha;
  };
  const samplesIn = regionSamples(grid);
  for (const application of layers.flatMap(applicationsOf)) {
    const colour = chargeColour(application.charge, paper, medium);
    if (!colour) continue;
    const within = (application.clips ?? []).map(({ region }) => samplesIn(region));
    const reserved = (application.reserves ?? []).flatMap((footprint) => (footprint.kind === 'region' ? [samplesIn(footprint.region)] : []));
    const visit = (at: number) => {
      if (within.every((inside) => inside[at] === 1) && !reserved.some((inside) => inside[at] === 1)) lay(at, colour.rgb, colour.alpha);
    };
    if (application.kind === 'fill') {
      stampRingsScan(paintingRegionRings(application.area.region), grid, visit);
    } else if (application.kind === 'stroke') {
      const radius = application.diameterPx / 2;
      for (const path of application.subpaths) sweep(path, radius, grid, visit);
    }
  }
  return canvas;
}

/**
 * Which samples of `grid` lie in a region, 1 or 0, scanned the first time each region is asked for. A look shares one
 * clip across hundreds of marks, often as a fresh region object round the same rings, so a polygon is known by its rings.
 */
function regionSamples(grid: StampSampleGrid): (region: Region) => Uint8Array {
  const scanned = new Map<object, Uint8Array>();
  return (region) => {
    const key = region.kind === 'polygon' ? region.rings : region, known = scanned.get(key);
    if (known) return known;
    const inside = new Uint8Array(grid.columns * grid.rows);
    stampRingsScan(paintingRegionRings(region), grid, (at) => (inside[at] = 1));
    scanned.set(key, inside);
    return inside;
  };
}

/** Visit each sample within `radius` of `path` once. */
function sweep(path: readonly { readonly x: number; readonly y: number }[], radius: number, grid: StampSampleGrid, visit: (at: number) => void) {
  const seen = new Set<number>();
  path.forEach((a, k) => {
    const b = path[k + 1] ?? a, dx = b.x - a.x, dy = b.y - a.y, span = dx * dx + dy * dy;
    const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - radius - grid.x0) / grid.cell)), i1 = Math.min(grid.columns - 1, Math.ceil((Math.max(a.x, b.x) + radius - grid.x0) / grid.cell));
    const j0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - radius - grid.y0) / grid.cell)), j1 = Math.min(grid.rows - 1, Math.ceil((Math.max(a.y, b.y) + radius - grid.y0) / grid.cell));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = grid.x0 + i * grid.cell - a.x, y = grid.y0 + j * grid.cell - a.y, along = span ? Math.min(1, Math.max(0, (x * dx + y * dy) / span)) : 0;
        const at = j * grid.columns + i;
        if ((x - dx * along) ** 2 + (y - dy * along) ** 2 <= radius * radius && !seen.has(at)) {
          seen.add(at);
          visit(at);
        }
      }
    }
  });
}
