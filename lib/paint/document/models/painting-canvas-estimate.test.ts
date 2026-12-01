import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stampRasterIndex } from '#lib/paint/painting/models/stamp-raster.ts';
import { paintingCanvasEstimate } from './painting-canvas-estimate.ts';
import type { DirectApplication, LayerNode } from './painting-document.ts';

const stroke = (key: string, y: number, pigment: `#${string}`, opacityCap = 1): DirectApplication => ({
  key, seed: key, kind: 'stroke', subpaths: [[{ x: 10, y }, { x: 90, y }]], brush: { style: 'oil', brush: 'round' }, diameterPx: 10,
  charge: { kind: 'paint', mix: { parts: [{ pigment, amount: 1 }], strength: 1 }, opacityCap },
});
const layer = (applications: DirectApplication[]): LayerNode[] => [{ key: 'marks', washes: [{ key: 'marks.pass', wetHistory: false, applications }] }];
const grid = { x0: 0, y0: 0, cell: 1, columns: 100, rows: 100 };

test('strokes lay their colour along their path in order, a glaze part of the way, and the paper shows elsewhere', () => {
  const canvas = paintingCanvasEstimate(layer([stroke('red', 50, '#ff0000'), stroke('blue', 52, '#0000ff', 0.5)]), grid, '#ffffff');
  const rgbAt = (x: number, y: number) => [...canvas.rgb.subarray(3 * stampRasterIndex(canvas, x, y), 3 * stampRasterIndex(canvas, x, y) + 3)];
  assert.deepEqual(rgbAt(50, 46), [1, 0, 0]);
  assert.deepEqual(rgbAt(50, 52), [0.5, 0, 0.5]);
  assert.deepEqual(rgbAt(50, 20), [1, 1, 1]);
  assert.equal(canvas.cover[stampRasterIndex(canvas, 50, 20)], 0);
});
