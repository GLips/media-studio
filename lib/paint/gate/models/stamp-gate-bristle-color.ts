// A loaded stroke on bare paper with a fully covered belly. Unloading, paper grain and tip noise are absent:
// any spread in the painted colour inside the pull must come from the brush's mixture.
import { PAINT_MEDIA } from '#lib/paint/materials/models/paint-medium.ts';
import { compileStampPaintRecipe } from '#lib/paint/painting/models/stamp-paint-recipe-compile.ts';
import { stampPaintRecipe } from '#lib/paint/painting/models/stamp-paint-recipe.ts';
import { STAMP_GATE_IMAGES, STAMP_GATE_WHITE, stampGateBrush } from './stamp-gate-paintings.ts';
import type { StampGateWashCase } from './stamp-gate-washes.ts';

/** A bristled and an unvaried pull laid at full flow, read inside their solid cores. */
export function stampGateBristleColorCase(): StampGateWashCase {
  const id = 'wash/bristle-color', width = 112, height = 64;
  const medium = { ...PAINT_MEDIA.gouache, unloading: { kind: 'never' } } as const;
  const painting = compileStampPaintRecipe(stampPaintRecipe({ paper: STAMP_GATE_WHITE, mixing: { kind: 'pigment', medium, pigments: {} } }, p => p.group('paint', { composite: 'opaque' }, g => g.passage('pulls', { wetHistory: false }, pass => {
    for (const [y, colorVariation] of [[16, undefined], [48, { bristles: 10, strength: 0.04, ridge: 0.04 }]] as const) {
      pass.stroke(`pull-${y}`, { brush: stampGateBrush('Round', { colorVariation, flow: 1 }), size: 24, path: [{ x: 10, y }, { x: 102, y }], well: { paint: { kind: 'color', color: '#61484e' } } });
    }
  }))));
  return { id, property: 'frame', subject: { width, height, t: 0, painting, images: STAMP_GATE_IMAGES }, read: rgba => {
    const range = (y: number) => {
      const values = [];
      for (let row = y - 5; row <= y + 5; row++) for (let x = 25; x < 85; x++) values.push(rgba[4 * (width * row + x)]);
      return Math.max(...values) - Math.min(...values);
    };
    const plain = range(16), bristled = range(48);
    return { id, passed: plain <= 1 && bristled >= 4, detail: `red range in the solid belly: plain ${plain}, bristled ${bristled}` };
  } };
}
