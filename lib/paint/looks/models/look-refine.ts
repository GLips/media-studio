// look-refine.ts: painting a reference picture coarse to fine, after Hertzmann's painterly rendering (1998): each brush
// size sees the reference blurred to its own scale and lays curved strokes only where the canvas so far still differs
// from it by more than a threshold. Any reference serves: a subject's lit picture, a still, a footage frame.
//
// Every drawing is painted alone: the canvas so far is what this drawing's earlier draws laid, never the last frame.

import { paintingCanvasEstimate } from '#lib/paint/document/models/painting-canvas-estimate.ts';
import type { BrushRef, Clip, DirectApplication, Hex, LayerNode, Mix } from '#lib/paint/document/models/painting-document.ts';
import { stampRasterBlur, stampRasterIndex, stampRasterOf, type StampRaster } from '#lib/paint/painting/models/stamp-raster.ts';
import type { StampSampleGrid } from '#lib/paint/painting/models/stamp-region.ts';
import { seededRandom } from '#lib/picture/motion/models/random.ts';
import { redrawSeed, type RedrawToken } from '#lib/timing/drawings/models/drawing-schedule.ts';
import type { Subject } from '#lib/paint/subject/models/subject.ts';
import { lookDraw, type LookSheetSoFar } from './look-step.ts';

/** The sheet so far as a raster on `grid`: an estimate of what its earlier draws laid, never the solve itself. */
export const lookCanvasSoFar = ({ layers, paper }: LookSheetSoFar, grid: StampSampleGrid): StampRaster => paintingCanvasEstimate(layers, grid, paper.color);

/** One brush size of a refinement: marks `radiusPx` wide laid where canvas and reference differ by `threshold` or more. */
export type LookRefinePass = {
  readonly radiusPx: number;
  /** Mean colour distance (|Δr|+|Δg|+|Δb|, 0..3) over a cell that earns it a mark; 0 lays everywhere the reference shows. */
  readonly threshold: number;
  /** How far a stroke may curve on, in steps of its radius, while the reference holds its colour. */
  readonly reach: number;
};

/** A stroke a pass decided on: its points, its colour (sRGB 0..1) and its seed. */
export type LookRefineStroke = { readonly points: readonly { x: number; y: number }[]; readonly rgb: readonly [number, number, number]; readonly seed: string };

const distance = (a: Float32Array, i: number, b: Float32Array, j: number) =>
  Math.abs(a[3 * i] - b[3 * j]) + Math.abs(a[3 * i + 1] - b[3 * j + 1]) + Math.abs(a[3 * i + 2] - b[3 * j + 2]);
const luma = (r: StampRaster, at: number) => 0.25 * r.rgb[3 * at] + 0.58 * r.rgb[3 * at + 1] + 0.17 * r.rgb[3 * at + 2];

/**
 * The strokes one pass lays over `canvas` toward `reference`, in a shuffled order: per cell of its radius where the
 * mean difference passes the threshold, one stroke from the cell's worst sample, curving across the blurred
 * reference's gradient until its colour no longer matches. `key` and `token` seed it; `where` limits it to samples a
 * caller owns.
 */
export function lookRefineStrokes(reference: StampRaster, canvas: StampRaster, pass: LookRefinePass, key: string, token: RedrawToken,
  where: (at: number) => boolean = () => true): LookRefineStroke[] {
  const { grid } = reference, blurred = stampRasterBlur(reference, pass.radiusPx), cellSamples = Math.max(1, Math.round(pass.radiusPx / grid.cell));
  const strokes: LookRefineStroke[] = [];
  for (let cj = 0; cj < grid.rows; cj += cellSamples) {
    for (let ci = 0; ci < grid.columns; ci += cellSamples) {
      let sum = 0, count = 0, worst = -1, worstAt = -1;
      for (let j = cj; j < Math.min(grid.rows, cj + cellSamples); j++) {
        for (let i = ci; i < Math.min(grid.columns, ci + cellSamples); i++) {
          const at = j * grid.columns + i;
          if (!(reference.cover[at] > 0.5) || !where(at)) continue;
          const d = distance(blurred.rgb, at, canvas.rgb, at);
          sum += d;
          count++;
          if (d > worst) [worst, worstAt] = [d, at];
        }
      }
      if (!count || sum / count < pass.threshold) continue;
      const seed = redrawSeed(`${key}.c-${ci}-${cj}`, token);
      strokes.push(curvedStroke(blurred, canvas, worstAt, pass, seed));
    }
  }
  const order = seededRandom(redrawSeed(`${key}.order`, token));
  return strokes.map((stroke) => ({ stroke, rank: order() })).toSorted((a, b) => a.rank - b.rank).map(({ stroke }) => stroke);
}

/** Hertzmann's curved stroke from sample `at`: steps of the radius along the reference's isophote, at most `reach` of them. */
function curvedStroke(blurred: StampRaster, canvas: StampRaster, at: number, { radiusPx, reach }: LookRefinePass, seed: string): LookRefineStroke {
  const { grid } = blurred, rgb = [blurred.rgb[3 * at], blurred.rgb[3 * at + 1], blurred.rgb[3 * at + 2]] as const;
  const random = seededRandom(seed);
  let x = grid.x0 + (at % grid.columns) * grid.cell, y = grid.y0 + Math.floor(at / grid.columns) * grid.cell, last = { dx: 0, dy: 0 };
  const points = [{ x, y }], own = Float32Array.from(rgb);
  for (let k = 0; k < reach; k++) {
    const here = stampRasterIndex(blurred, x, y);
    if (here < 0 || !(blurred.cover[here] > 0.5)) break;
    // Past the first step, stop where the reference has left this colour more than the canvas has.
    if (k > 0 && distance(blurred.rgb, here, own, 0) > distance(blurred.rgb, here, canvas.rgb, here)) break;
    const step = grid.cell, gx = sampleLuma(blurred, x + step, y) - sampleLuma(blurred, x - step, y), gy = sampleLuma(blurred, x, y + step) - sampleLuma(blurred, x, y - step);
    let dx: number, dy: number;
    if (Math.hypot(gx, gy) < 1e-3) {
      // Where the reference is flat, keep going, or start at an angle of the seed's.
      const angle = k ? Math.atan2(last.dy, last.dx) : -0.45 + 0.8 * (random() - 0.5);
      [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    } else {
      const g = Math.hypot(gx, gy);
      [dx, dy] = [-gy / g, gx / g];
      if (dx * last.dx + dy * last.dy < 0) [dx, dy] = [-dx, -dy];
    }
    x += radiusPx * dx;
    y += radiusPx * dy;
    last = { dx, dy };
    points.push({ x, y });
  }
  return { points, rgb, seed };
}

function sampleLuma(raster: StampRaster, x: number, y: number): number {
  const at = stampRasterIndex(raster, x, y);
  return at < 0 ? 0 : luma(raster, at);
}

// ---- colour as mixes ------------------------------------------------------------------------------------------------

const toHex = (rgb: ArrayLike<number>): Hex => `#${[0, 1, 2].map((c) => Math.round(Math.min(1, Math.max(0, rgb[c])) * 255).toString(16).padStart(2, '0')).join('')}`;

/**
 * Colours as mixes of at most `pigments` hex pigments, since a layer mixes a dozen at most: the pigments are the
 * colours' k-means centres, and each colour takes its nearest pure. Mixing two would grade finer, but two opaque
 * pigments mix duller than either, so a passage greys.
 */
export function lookColourMixes(colours: readonly (readonly number[])[], pigments = 12): Mix[] {
  if (!colours.length) return [];
  const k = Math.min(pigments, colours.length), centres = Array.from({ length: k }, (_, i) => [...colours[Math.floor((i * colours.length) / k)]]);
  const nearest = (colour: readonly number[]) => centres.reduce((best, centre, i) => {
    const d = Math.hypot(centre[0] - colour[0], centre[1] - colour[1], centre[2] - colour[2]);
    return d < best.d ? { i, d } : best;
  }, { i: 0, d: Infinity }).i;
  for (let round = 0; round < 8; round++) {
    const sums = centres.map(() => [0, 0, 0, 0]);
    for (const colour of colours) {
      const sum = sums[nearest(colour)];
      for (let c = 0; c < 3; c++) sum[c] += colour[c];
      sum[3]++;
    }
    sums.forEach((sum, i) => {
      if (sum[3]) centres[i] = [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]];
    });
  }
  const hexes = centres.map(toHex);
  return colours.map((colour) => ({ parts: [{ pigment: hexes[nearest(colour)], amount: 1 }], strength: 1 }));
}

// ---- the refine draw ----------------------------------------------------------------------------------------------

/** What a refine draw needs besides its passes: the reference it paints toward, and how it lays a mark. */
export type LookRefineSettings = {
  readonly passes: readonly LookRefinePass[];
  readonly brush: BrushRef;
  /** A mark's width over its pass's radius. */
  readonly breadth: number;
  readonly opacity: number;
  /** Where its marks may show; everywhere when left out. */
  readonly clips?: readonly Clip[];
};

/** The strokes as one layer of mixes, keyed under `key`: what a refining draw returns for its passes. */
export function lookRefineLayer(key: string, strokes: readonly (LookRefineStroke & { readonly radiusPx: number })[], { brush, breadth, opacity, clips }: Omit<LookRefineSettings, 'passes'>): LayerNode[] {
  const mixes = lookColourMixes(strokes.map(({ rgb }) => rgb));
  const applications = strokes.map(({ points, seed, radiusPx }, s): DirectApplication => ({
    key: `${key}.s-${s}`, seed, kind: 'stroke', brush, diameterPx: 2 * radiusPx * breadth, subpaths: [points],
    charge: { kind: 'paint', mix: mixes[s], opacityCap: opacity }, ...(clips && { clips }),
  }));
  return applications.length ? [{ key, washes: [{ key: `${key}.pass`, wetHistory: false, applications }] }] : [];
}

/**
 * A draw that paints `reference(subject)` in `passes`, each reading the canvas its earlier passes and the sheet's
 * earlier draws laid. With a flat subject and a still for its reference, it paints the still.
 */
export function lookRefineDraw<N extends string>(name: N, description: string, settings: LookRefineSettings, reference: (subject: Subject) => StampRaster) {
  return lookDraw(name, description, settings, (subject, { passes, ...lay }, token, before) => {
    const target = reference(subject);
    let laid = before.layers;
    passes.forEach((pass, p) => {
      const canvas = lookCanvasSoFar({ layers: laid, paper: before.paper }, target.grid);
      const strokes = lookRefineStrokes(target, canvas, pass, `${name}.p-${p}`, token).map((stroke) => Object.assign({ radiusPx: pass.radiusPx }, stroke));
      laid = [...laid, ...lookRefineLayer(`${name}.p-${p}`, strokes, lay)];
    });
    return laid.slice(before.layers.length);
  });
}

/** A still's pixels (RGBA bytes, `width` wide) as a reference raster, one sample a pixel from (0, 0); alpha is cover. */
export function lookStillReference(pixels: Uint8Array | Uint8ClampedArray, width: number, height: number): StampRaster {
  const raster = stampRasterOf({ x0: 0, y0: 0, cell: 1, columns: width, rows: height });
  for (let at = 0; at < width * height; at++) {
    for (let c = 0; c < 3; c++) raster.rgb[3 * at + c] = pixels[4 * at + c] / 255;
    raster.cover[at] = pixels[4 * at + 3] / 255;
  }
  return raster;
}
