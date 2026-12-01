// look-refine.ts: painting a reference picture coarse to fine, after Hertzmann's painterly rendering (1998): each brush
// size sees the reference blurred to its own scale and lays curved strokes only where the canvas so far still differs
// from it by more than a threshold. Any reference serves: a subject's lit picture, a still, a footage frame.
//
// Every drawing is painted alone: the canvas so far is what this drawing's earlier draws laid, never the last frame.

import { paintingCanvasEstimate } from '#lib/paint/document/models/painting-canvas-estimate.ts';
import type { BrushRef, Clip, DirectApplication, Hex, LayerNode } from '#lib/paint/document/models/painting-document.ts';
import { paintColorLaying } from '#lib/paint/materials/models/paint-color-laying.ts';
import { stampRasterBlur, stampRasterIndex, stampRasterOf, type StampRaster } from '#lib/paint/painting/models/stamp-raster.ts';
import type { StampSampleGrid } from '#lib/paint/painting/models/stamp-region.ts';
import { seededRandom } from '#lib/picture/motion/models/random.ts';
import { redrawSeed, type RedrawToken } from '#lib/timing/drawings/models/drawing-schedule.ts';
import type { SubjectWithEvidence } from '#lib/paint/subject/models/subject-check.ts';
import type { SubjectEvidenceKind } from '#lib/paint/subject/models/subject-evidence.ts';
import { addToAmbientTraceSpan, tracedSync } from '#lib/platform/trace/models/trace-recorder.ts';
import { LOOK_TRACE_KIND, lookDraw, type LookSheetSoFar } from './look-step.ts';
import type { LookStrokeField } from './look-stroke-field.ts';

/** The sheet so far as a raster on `grid`: an estimate of what its earlier draws laid, never the solve itself. */
export const lookCanvasSoFar = ({ layers, paper, medium }: LookSheetSoFar, grid: StampSampleGrid): StampRaster =>
  tracedSync('canvas so far', () => paintingCanvasEstimate(layers, grid, paper.color, medium), { kind: LOOK_TRACE_KIND });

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

const distance = (a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number) =>
  Math.abs(a[3 * i] - b[3 * j]) + Math.abs(a[3 * i + 1] - b[3 * j + 1]) + Math.abs(a[3 * i + 2] - b[3 * j + 2]);
const luma = (r: StampRaster, at: number) => 0.25 * r.rgb[3 * at] + 0.58 * r.rgb[3 * at + 1] + 0.17 * r.rgb[3 * at + 2];

/**
 * The strokes one pass lays over `canvas` toward `reference`, shuffled: per cell of its radius whose mean difference
 * passes the threshold, one stroke from its worst sample, curving across the blurred reference's gradient (or along
 * `field`) while its colour still matches. `key` and `token` seed it; `where` limits it to a caller's samples.
 */
export function lookRefineStrokes(reference: StampRaster, canvas: StampRaster, pass: LookRefinePass, key: string, token: RedrawToken,
  { where = () => true, field }: { readonly where?: (at: number) => boolean; readonly field?: LookStrokeField } = {}): LookRefineStroke[] {
  // The difference is judged on the reference as this size sees it, but a stroke takes its colour nearly sharp: a
  // colour blurred to the brush's size greys every small saturated passage it lays.
  const { grid } = reference, blurred = stampRasterBlur(reference, pass.radiusPx), tinted = stampRasterBlur(reference, pass.radiusPx / 4), cellSamples = Math.max(1, Math.round(pass.radiusPx / grid.cell));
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
      const stroke = curvedStroke(reference, blurred, tinted, canvas, worstAt, pass, seed, field);
      if (stroke) strokes.push(stroke);
    }
  }
  const order = seededRandom(redrawSeed(`${key}.order`, token));
  return strokes.map((stroke) => ({ stroke, rank: order() })).toSorted((a, b) => a.rank - b.rank).map(({ stroke }) => stroke);
}

/**
 * How far, |Δr|+|Δg|+|Δb|, the sharp reference may stray from a stroke's colour before the stroke stops: enough to
 * ride a gradient's slow turn and a loaded brush's own shift, little enough that a stripe or a lid edge ends it.
 */
const LOOK_STROKE_STOP = 0.3;

/**
 * The fewest steps a stroke an edge stops may run, as Hertzmann's minimum length: one stopped sooner is a dot, and dots
 * strung along an edge bead it, so it lays nothing.
 */
const LOOK_STROKE_LEAST_STEPS = 2;

/**
 * Whether a stroke of colour `rgb` (sRGB 0..1), `radiusPx` wide, reaching `at` heading `heading` (a unit vector), has
 * met an edge: the sharp reference there, or where its leading edge lies, has left its colour. A blurred reference
 * would let a broad stroke run a radius past a hard edge. Where the reference shows nothing, nothing stops it.
 */
export function lookStrokeDeparts(reference: StampRaster, rgb: ArrayLike<number>, at: { readonly x: number; readonly y: number }, heading: { readonly dx: number; readonly dy: number }, radiusPx: number): boolean {
  return [0, 0.8 * radiusPx].some((ahead) => {
    const k = stampRasterIndex(reference, at.x + ahead * heading.dx, at.y + ahead * heading.dy);
    return k >= 0 && reference.cover[k] > 0.5 && distance(reference.rgb, k, rgb, 0) > LOOK_STROKE_STOP;
  });
}

/**
 * The stretch of a laid-out path, `points[first..last]`, a stroke of colour `rgb` keeps around `points[from]` before
 * meeting an edge either way (lookStrokeDeparts): for a pull placed at its middle rather than grown from one end.
 * Undefined when the edges leave it fewer than LOOK_STROKE_LEAST_STEPS steps of the path: it lays nothing.
 */
export function lookStrokeHeldSpan(reference: StampRaster, rgb: ArrayLike<number>, points: readonly { readonly x: number; readonly y: number }[], radiusPx: number, from: number): { readonly first: number; readonly last: number } | undefined {
  const held = (k: number, toward: number) => {
    const p = points[toward], q = points[k], length = Math.hypot(p.x - q.x, p.y - q.y) || 1;
    return !lookStrokeDeparts(reference, rgb, p, { dx: (p.x - q.x) / length, dy: (p.y - q.y) / length }, radiusPx);
  };
  let first = from, last = from;
  while (last + 1 < points.length && held(last, last + 1)) last++;
  while (first > 0 && held(first, first - 1)) first--;
  const whole = first === 0 && last === points.length - 1;
  return whole || last - first >= LOOK_STROKE_LEAST_STEPS ? { first, last } : undefined;
}

/**
 * Hertzmann's curved stroke from sample `at`: steps of the radius along the reference's isophote, at most `reach` of
 * them. Undefined when an edge stops it within LOOK_STROKE_LEAST_STEPS.
 */
function curvedStroke(reference: StampRaster, blurred: StampRaster, tinted: StampRaster, canvas: StampRaster, at: number, { radiusPx, reach }: LookRefinePass, seed: string,
  field: LookStrokeField | undefined): LookRefineStroke | undefined {
  const { grid } = blurred, rgb = [tinted.rgb[3 * at], tinted.rgb[3 * at + 1], tinted.rgb[3 * at + 2]] as const;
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
    if (field) {
      const angle = field({ x, y }, seed);
      [dx, dy] = [Math.cos(angle), Math.sin(angle)];
      if (dx * last.dx + dy * last.dy < 0) [dx, dy] = [-dx, -dy];
    } else if (Math.hypot(gx, gy) < 1e-3) {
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
    if (lookStrokeDeparts(reference, rgb, { x, y }, { dx, dy }, radiusPx)) return points.length > LOOK_STROKE_LEAST_STEPS ? { points, rgb, seed } : undefined;
    last = { dx, dy };
    points.push({ x, y });
  }
  return { points, rgb, seed };
}

function sampleLuma(raster: StampRaster, x: number, y: number): number {
  const at = stampRasterIndex(raster, x, y);
  return at < 0 ? 0 : luma(raster, at);
}

// ---- colour as pigment batches -------------------------------------------------------------------------------------

const toHex = (rgb: ArrayLike<number>): Hex => `#${[0, 1, 2].map((c) => Math.round(Math.min(1, Math.max(0, rgb[c])) * 255).toString(16).padStart(2, '0')).join('')}`;

type StrokeApplication = Extract<DirectApplication, { readonly kind: 'stroke' }>;

/** Marks per layer: each layer mixes twelve pigments at most, so a short run of marks keeps every colour near its own. */
const LOOK_PIGMENT_BATCH = 24;

/** The k-means centres of `colours`, at most `count`, and each colour's nearest. */
function colourCentres(colours: readonly (readonly number[])[], count: number): { centres: number[][]; nearest: (colour: readonly number[]) => number } {
  const k = Math.min(count, colours.length), centres = Array.from({ length: k }, (_, i) => [...colours[Math.floor((i * colours.length) / k)]]);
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
  return { centres, nearest };
}

/** A mark waiting for its paint: everything but the charge, and the colour (sRGB 0..1) it should land as. */
export type LookPigmentMark = { readonly application: Omit<StrokeApplication, 'charge'>; readonly rgb: readonly number[] };

/**
 * Marks as layers landing each mark's colour, in order: runs of a few dozen, each a layer of its own twelve pigments
 * (a layer's most), each written to dry to its colour over the sheet's paper in its medium. A mark takes one pure
 * pigment: two opaque pigments mix duller than either.
 */
export function lookPigmentLayers(key: string, marks: readonly LookPigmentMark[], opacity: number, { paper, medium }: Pick<LookSheetSoFar, 'paper' | 'medium'>): LayerNode[] {
  const layers: LayerNode[] = [];
  addToAmbientTraceSpan('marks', marks.length, 'marks');
  addToAmbientTraceSpan('pigment batches', Math.ceil(marks.length / LOOK_PIGMENT_BATCH), 'layers');
  for (let start = 0; start < marks.length; start += LOOK_PIGMENT_BATCH) {
    const run = marks.slice(start, start + LOOK_PIGMENT_BATCH), { centres, nearest } = colourCentres(run.map(({ rgb }) => rgb), 12);
    const pigments = centres.map((centre) => paintColorLaying(toHex(centre), medium, paper.color));
    const applications = run.map(({ application, rgb }): StrokeApplication => Object.assign({}, application, { charge: { kind: 'paint' as const, mix: { parts: [{ pigment: pigments[nearest(rgb)], amount: 1 }], strength: 1 }, opacityCap: opacity } }));
    const batch = `${key}.b-${start / LOOK_PIGMENT_BATCH}`;
    layers.push({ key: batch, washes: [{ key: `${batch}.pass`, wetHistory: false, applications }] });
  }
  return layers;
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

/** The strokes as layers keyed under `key`, landing their colours on `sheet`: what a refining draw returns for its passes. */
export function lookRefineLayer(key: string, strokes: readonly (LookRefineStroke & { readonly radiusPx: number })[], { brush, breadth, opacity, clips }: Omit<LookRefineSettings, 'passes'>,
  sheet: Pick<LookSheetSoFar, 'paper' | 'medium'>): LayerNode[] {
  const marks = strokes.map(({ points, seed, radiusPx, rgb }, s): LookPigmentMark => ({
    application: { key: `${key}.s-${s}`, seed, kind: 'stroke', brush, diameterPx: 2 * radiusPx * breadth, subpaths: [points], ...(clips && { clips }) }, rgb,
  }));
  return lookPigmentLayers(key, marks, opacity, sheet);
}

/**
 * A draw that paints `reference(subject)` in `passes`, each reading the canvas its earlier passes and the sheet's
 * earlier draws laid. `evidence` is what the reference reads of the subject (subjectPicture: `surface` and
 * `illumination`), checked before it draws. With a flat subject and a still for its reference, it paints the still.
 */
export function lookRefineDraw<N extends string, E extends SubjectEvidenceKind = never>(name: N, description: string, settings: LookRefineSettings,
  reference: (subject: SubjectWithEvidence<E>) => StampRaster, evidence: readonly E[] = []) {
  return lookDraw(name, description, settings, (subject, { passes, ...lay }, token, before) => {
    const target = reference(subject);
    let laid = before.layers;
    passes.forEach((pass, p) => tracedSync(`round ${p} at ${pass.radiusPx} px`, () => {
      const canvas = lookCanvasSoFar({ ...before, layers: laid }, target.grid);
      const strokes = lookRefineStrokes(target, canvas, pass, `${name}.p-${p}`, token).map((stroke) => Object.assign({ radiusPx: pass.radiusPx }, stroke));
      laid = [...laid, ...lookRefineLayer(`${name}.p-${p}`, strokes, lay, before)];
    }, { kind: LOOK_TRACE_KIND }));
    return laid.slice(before.layers.length);
  }, evidence);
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
