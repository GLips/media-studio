// stamp-raster.ts: a picture as samples on a grid, the common currency between a painting and what it paints from: a
// lit 3D render, a still, a footage frame, the canvas so far. A refining pass compares two of them where it might lay
// a mark.

import type { StampSampleGrid } from './stamp-region.ts';

/** `rgb`: three sRGB values 0..1 per sample of `grid`, row by row. `cover`: 0..1 per sample, 0 where nothing shows. */
export type StampRaster = { readonly grid: StampSampleGrid; readonly rgb: Float32Array; readonly cover: Float32Array };

/** An empty raster on `grid`, every sample `colour` (sRGB 0..1) uncovered. */
export function stampRasterOf(grid: StampSampleGrid, colour: readonly [number, number, number] = [0, 0, 0]): StampRaster {
  const count = grid.columns * grid.rows, rgb = new Float32Array(3 * count);
  for (let at = 0; at < count; at++) rgb.set(colour, 3 * at);
  return { grid, rgb, cover: new Float32Array(count) };
}

/** The index of the sample nearest (x, y) px, or -1 off the grid. */
export function stampRasterIndex({ grid }: StampRaster, x: number, y: number): number {
  const i = Math.round((x - grid.x0) / grid.cell), j = Math.round((y - grid.y0) / grid.cell);
  return i < 0 || j < 0 || i >= grid.columns || j >= grid.rows ? -1 : j * grid.columns + i;
}

/** The colour of the sample nearest (x, y) px where something covers it, else null. */
export function stampRasterAt(raster: StampRaster, x: number, y: number): readonly [number, number, number] | null {
  const at = stampRasterIndex(raster, x, y);
  if (at < 0 || !(raster.cover[at] > 0)) return null;
  return [raster.rgb[3 * at], raster.rgb[3 * at + 1], raster.rgb[3 * at + 2]];
}

/** A reference on a canvas read's grid. Each coarse cell compares the same nine texels as readStampSheetsGrid. */
export function stampRasterOnGrid(source: StampRaster, grid: StampSampleGrid): StampRaster {
  const raster = stampRasterOf(grid), side = grid.cell > 1 ? 3 : 1;
  for (let i = 0; i < raster.cover.length; i++) {
    const x = grid.x0 + (i % grid.columns) * grid.cell, y = grid.y0 + Math.floor(i / grid.columns) * grid.cell;
    let cover = 0;
    for (let j = 0; j < side; j++) for (let k = 0; k < side; k++) {
      const px = Math.floor(x + (k - (side - 1) / 2) * grid.cell / side), py = Math.floor(y + (j - (side - 1) / 2) * grid.cell / side);
      const at = stampRasterIndex(source, px, py);
      if (at < 0) continue;
      const alpha = source.cover[at];
      cover += alpha;
      for (let c = 0; c < 3; c++) raster.rgb[3 * i + c] += alpha * source.rgb[3 * at + c];
    }
    if (cover) for (let c = 0; c < 3; c++) raster.rgb[3 * i + c] /= cover;
    raster.cover[i] = cover / (side * side);
  }
  return raster;
}

/**
 * `raster` blurred over about `radiusPx`, colour weighted by cover so an edge doesn't darken toward what isn't there:
 * a coarse brush's view of it. Three box passes each way, near enough a gaussian.
 */
export function stampRasterBlur(raster: StampRaster, radiusPx: number): StampRaster {
  const { grid } = raster, r = Math.round(radiusPx / grid.cell / Math.sqrt(3));
  if (r < 1) return raster;
  const count = grid.columns * grid.rows, planes = [0, 1, 2].map((c) => Float32Array.from({ length: count }, (_, at) => raster.rgb[3 * at + c] * raster.cover[at]));
  const cover = Float32Array.from(raster.cover);
  for (const plane of [...planes, cover]) {
    for (let pass = 0; pass < 3; pass++) {
      boxLine(plane, grid.rows, grid.columns, 1, grid.columns, r);
      boxLine(plane, grid.columns, grid.rows, grid.columns, 1, r);
    }
  }
  const rgb = new Float32Array(3 * count);
  for (let at = 0; at < count; at++) for (let c = 0; c < 3; c++) rgb[3 * at + c] = cover[at] > 1e-4 ? planes[c][at] / cover[at] : 0;
  return { grid, rgb, cover };
}

/** Coverage blurred with three box filters whose combined variance approximates a Gaussian of `sigmaPx`. */
export function stampRasterBlurCover({ grid, cover }: StampRaster, sigmaPx: number): Float32Array {
  const sigma = sigmaPx / grid.cell, radius = Math.floor((Math.sqrt(1 + 4 * sigma * sigma) - 1) / 2);
  // A box of radius r has variance r(r+1)/3. Round the number of larger boxes, rather than their common radius.
  const larger = Math.round(3 * (sigma * sigma - radius * (radius + 1)) / (2 * (radius + 1)));
  const blurred = Float32Array.from(cover);
  for (let pass = 0; pass < 3; pass++) {
    const r = radius + Number(pass < larger);
    if (!r) continue;
    boxLine(blurred, grid.rows, grid.columns, 1, grid.columns, r);
    boxLine(blurred, grid.columns, grid.rows, grid.columns, 1, r);
  }
  return blurred;
}

/** A running box mean of radius `r` along each of `lines` lines of `length` samples, `step` apart within a line. */
function boxLine(values: Float32Array, lines: number, length: number, step: number, lineStep: number, r: number) {
  const row = new Float32Array(length);
  for (let line = 0; line < lines; line++) {
    const base = line * lineStep;
    for (let k = 0; k < length; k++) row[k] = values[base + k * step];
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += row[Math.min(length - 1, Math.max(0, k))];
    for (let k = 0; k < length; k++) {
      values[base + k * step] = sum / (2 * r + 1);
      sum += row[Math.min(length - 1, k + r + 1)] - row[Math.max(0, k - r)];
    }
  }
}
