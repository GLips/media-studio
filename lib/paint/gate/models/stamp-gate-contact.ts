// stamp-gate-contact.ts: where water lands, held to the touch law (stamp-wet-contact.ts) applied pixel by pixel, as
// the wet field takes it. A fine checkerboard tip, 64 texels drawn 64 px across, so each pixel is touched wholly or not
// at all, is traced on the GPU; its coverage taken through stampTipTouch and averaged per 8 px cell must come to half
// in every cell wholly under the stamp. A pair a pixel apart, each touching where the other doesn't, must join to
// whole where both reach: averaged before joining, each would leave its cells half.

import { stampLinearDynamics } from '#lib/paint/brush/models/stamp-brush.ts';
import { PAINT_MEDIA } from '#lib/paint/materials/models/paint-medium.ts';
import { stampMarksPlan } from '#lib/paint/painting/models/stamp-mark-load.ts';
import { stampTipLevels } from '#lib/paint/brush/models/stamp-tip-levels.ts';
import { compileStampPaintRecipe, stampPassDeposits } from '#lib/paint/painting/models/stamp-paint-recipe-compile.ts';
import { stampPaintRecipe } from '#lib/paint/painting/models/stamp-paint-recipe.ts';
import { stampTipFullContact, stampTipTouch } from '#lib/paint/painting/models/stamp-wet-contact.ts';
import { STAMP_GATE_WHITE, stampGateAsset, stampGateBrush, type StampGateImage, type StampGatePainting } from './stamp-gate-paintings.ts';
import type { StampGateWashCheck } from './stamp-gate-layer.ts';

export const STAMP_GATE_CONTACT_IDS = ['contact/checker', 'contact/checker-pair', 'contact/small-stamp-area'] as const;
export type StampGateContactId = (typeof STAMP_GATE_CONTACT_IDS)[number];

const SIZE = 64;
/** The checkerboard: a texel of paint (0, as an image's dark) beside one of none. */
const CHECKER: StampGateImage = { size: SIZE, pixels: Uint8Array.from({ length: SIZE * SIZE }, (_, i) => (((i % SIZE) + Math.floor(i / SIZE)) % 2 ? 0 : 255)) };
/** The cells a case's touch is averaged over, px. */
const CELL = 8;
/** How far a cell's mean touch may sit from what it should be: a pixel's rounding at the tip's texels, not a law's order. */
const STAMP_GATE_CONTACT_TOLERANCE = 0.02;

/** Case `id`'s stamps, their pixel centres on the checker's texel centres: the pair's second a pixel right of the first. */
export function stampGateContactPainting(id: StampGateContactId): StampGatePainting {
  if (id === 'contact/small-stamp-area') return smallStampPainting();
  const at = id === 'contact/checker' ? [{ x: SIZE / 2 + 8, y: SIZE / 2 + 8 }] : [{ x: SIZE / 2 + 8, y: SIZE / 2 + 8 }, { x: SIZE / 2 + 9, y: SIZE / 2 + 8 }];
  const brush = stampGateBrush('Checker', { flow: 1, tip: { image: stampGateAsset('checker.png'), roundness: 1, sampling: 'isotropic' } });
  const painting = compileStampPaintRecipe(stampPaintRecipe({ paper: STAMP_GATE_WHITE, mixing: { kind: 'flat' } }, (p) => p.group('g', { composite: 'glaze', opacity: 1 }, (g) => g.passage('p', {}, (pass) => {
    pass.stamps('checker', { brush, size: SIZE, well: { paint: { kind: 'color', color: '#000000' } }, at });
  }))));
  return { painting, width: SIZE + 16, height: SIZE + 16, t: 0, images: { 'checker.png': CHECKER } };
}

/**
 * The GPU's traced coverage of case `id`'s painting through the touch law, each cell's mean: half in every cell wholly
 * under the single stamp, whole in every cell under both of the pair's.
 */
export function checkStampGateContact(id: StampGateContactId, traces: readonly { coverage: Float32Array; touch: Float32Array | null }[]): StampGateWashCheck {
  if (id === 'contact/small-stamp-area') return checkSmallStamps(traces[0].coverage, traces[1].coverage, traces[2].touch!);
  const coverage = traces[0].coverage;
  const gate = stampGateContactPainting(id), { width } = gate;
  const full = stampTipFullContact(stampTipLevels({ width: SIZE, height: SIZE, pixels: CHECKER.pixels }));
  // The stamp lays x and y 8 to 72; the pair's second, x 9 to 73.
  const [from, to, expected] = id === 'contact/checker' ? [8, SIZE + 8, 0.5] : [9, SIZE + 8, 1];
  let worst = 0, at = '', cells = 0;
  for (let y0 = CELL; y0 + CELL <= SIZE + 8; y0 += CELL) for (let x0 = Math.ceil(from / CELL) * CELL; x0 + CELL <= to; x0 += CELL) {
    let sum = 0;
    for (let y = y0; y < y0 + CELL; y++) for (let x = x0; x < x0 + CELL; x++) sum += stampTipTouch(coverage[y * width + x], 1, full);
    const mean = sum / CELL ** 2, difference = Math.abs(mean - expected);
    cells++;
    if (difference > worst) [worst, at] = [difference, `(${x0}, ${y0}): ${mean.toFixed(3)}, not ${expected}`];
  }
  return { id, passed: worst <= STAMP_GATE_CONTACT_TOLERANCE, detail: `${cells} cells, worst ${worst.toFixed(3)}${at && ` at ${at}`}` };
}


/** Each tip size at four rotations and sixteen subpixel phases. Each cell contains just its own stamp. */
function smallStampPainting(): StampGatePainting {
  const at = Array.from({ length: SIZE * 2 }, (_, i) => ({
    x: (i % CELL) * CELL + 3 + (i % 4) / 4, y: Math.floor(i / CELL) * CELL + 3 + (Math.floor(i / 4) % 4) / 4,
    rotation: (Math.floor(i / 16) % 4) * Math.PI / 12, diameter: i < SIZE ? 1.25 : 2,
  }));
  const brush = stampGateBrush('Fine checker', { flow: 1, accumulation: { kind: 'buildToOpacity' }, dynamics: stampLinearDynamics({ opacity: { pressure: 1 } }),
    tip: { image: stampGateAsset('checker.png'), roundness: 1, sampling: 'isotropic' } });
  const tool = { brush, size: 2, well: { paint: { kind: 'color', color: '#000000' } } } as const;
  const painting = compileStampPaintRecipe(stampPaintRecipe({ paper: STAMP_GATE_WHITE, mixing: { kind: 'pigment', medium: PAINT_MEDIA.watercolour, pigments: {} } }, p => p.group('g', { composite: 'opaque' }, g => {
    g.passage('paint', { wetHistory: false }, pass => {
      pass.stamps('fixed', { ...tool, at });
      // A falling opacity selects ordered accumulation, with the measured stamps at the same full opacity.
      pass.stamps('ordered', { ...tool, at: [...at, { x: -8, y: -8, pressure: 0.5 }] });
    });
    g.passage('water', {}, pass => pass.water('touch', { kind: 'stamps', brush, size: 2, at }));
  })));
  const plans = stampPassDeposits(painting.groups[0].passes[0]).map(d => stampMarksPlan(d.stamps, d.brush.accumulation).kind);
  if (plans.join() !== 'fixedBlend,ordered') throw new Error(`stamp gate: small checker paths are ${plans.join()}`);
  return { painting, width: SIZE, height: SIZE * 2, t: 0, images: { 'checker.png': CHECKER } };
}

/** Integrate the actual GPU planes. The checker paints half its footprint and touches all of it at this mip. */
function checkSmallStamps(fixed: Float32Array, ordered: Float32Array, touch: Float32Array): StampGateWashCheck {
  const readings = [];
  for (const [name, plane, fraction] of [['fixed', fixed, 0.5], ['ordered', ordered, 0.5], ['touch', touch, 1]] as const) {
    for (const [row, size] of [1.25, 2].entries()) {
      const areas = Array.from({ length: SIZE }, (_, i) => {
        const cell = (i % CELL) * CELL + (row * SIZE + Math.floor(i / CELL) * CELL) * SIZE;
        let area = 0;
        for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) area += plane[cell + y * SIZE + x];
        return area;
      });
      const lo = Math.min(...areas), hi = Math.max(...areas), expected = size ** 2 * fraction;
      // The mip's 8-bit rounding affects its mean. Phase and rotation must conserve that mass to half-float precision.
      readings.push({ passed: lo >= 0.99 * expected && hi <= 1.01 * expected && hi - lo <= 0.002 * expected,
        detail: `${name} ${size}px: ${lo.toFixed(4)}–${hi.toFixed(4)} px²` });
    }
  }
  return { id: 'contact/small-stamp-area', passed: readings.every(r => r.passed), detail: readings.map(r => r.detail).join(', ') };
}
