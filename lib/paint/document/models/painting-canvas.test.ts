import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stampRasterOf } from '#lib/paint/painting/models/stamp-raster.ts';
import { paintingCanvas, withPaintingCanvases } from './painting-canvas.ts';
import type { PaintingDocument } from './painting-document.ts';
import { painting } from './painting-source.ts';

const grid = { columns: 1, rows: 1, x0: 0, y0: 0, cell: 1 };
const prefix: PaintingDocument = { widthPx: 10, heightPx: 10, medium: 'gouache', paper: { color: '#f0e0df', absorbency: 0.3 }, layers: [{ key: 'base', washes: [] }] };

test('inline factories resume at their own read while two hosts await different paint', async () => {
  const plan = (red: number) => {
    let reads = 0;
    const done = withPaintingCanvases(run => run(() => painting({ default: () => {
      const canvas = paintingCanvas(prefix, grid);
      return { ...prefix, layers: [{ key: canvas.rgb[0] > 0.5 ? 'light' : 'dark', washes: [] }] };
    } })), async () => {
      assert.equal(++reads, 1);
      return stampRasterOf(grid, [red, 0, 0]);
    });
    return done.then(evaluation => evaluation.document.layers[0].key);
  };
  assert.deepEqual(await Promise.all([plan(0), plan(1)]), ['dark', 'light']);
});
