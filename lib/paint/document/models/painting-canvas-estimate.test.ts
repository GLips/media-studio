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
const near = (got: number[], want: number[]) => assert.ok(got.every((v, c) => Math.abs(v - want[c]) < 0.04), `${got.join(' ')} for ${want.join(' ')}`);
const grid = { x0: 0, y0: 0, cell: 1, columns: 100, rows: 100 };

test('strokes lay the colour they dry to along their path in order, a glaze part of the way, and the paper shows elsewhere', () => {
  const canvas = paintingCanvasEstimate(layer([stroke('dark', 50, '#261c29'), stroke('light', 52, '#b7c3b4', 0.5)]), grid, '#ffffff', 'gouache');
  const rgbAt = (x: number, y: number) => [...canvas.rgb.subarray(3 * stampRasterIndex(canvas, x, y), 3 * stampRasterIndex(canvas, x, y) + 3)];
  const [dark, light] = [[0x26, 0x1c, 0x29], [0xb7, 0xc3, 0xb4]].map((rgb) => rgb.map((v) => v / 255));
  near(rgbAt(50, 46), dark);
  near(rgbAt(50, 52), dark.map((v, c) => (v + light[c]) / 2));
  assert.deepEqual(rgbAt(50, 20), [1, 1, 1]);
  assert.equal(canvas.cover[stampRasterIndex(canvas, 50, 20)], 0);
});

test('a clipped stroke paints only inside its clip, and a region reserve keeps its paint out', () => {
  const square = { kind: 'polygon' as const, rings: [[{ x: 30, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 100 }, { x: 30, y: 100 }]] };
  const reserve = { kind: 'region' as const, region: { kind: 'ellipse' as const, center: { x: 40, y: 50 }, radiusX: 3, radiusY: 3 } };
  const canvas = paintingCanvasEstimate(layer([{ ...stroke('dark', 50, '#261c29'), clips: [{ region: square }], reserves: [reserve] }]), grid, '#ffffff', 'gouache');
  const coverAt = (x: number) => canvas.cover[stampRasterIndex(canvas, x, 50)];
  assert.deepEqual([20, 40, 50, 70].map(coverAt), [0, 0, 1, 0]);
});
