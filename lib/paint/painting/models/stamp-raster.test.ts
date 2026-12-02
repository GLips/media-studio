import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stampRasterBlurCover, stampRasterOf, stampRasterOnGrid } from './stamp-raster.ts';

test('a coarse cell averages coverage and the colour of its covered texels', () => {
  const picture = stampRasterOf({ x0: 0, y0: 0, cell: 1, rows: 3, columns: 3 });
  picture.rgb.set([1, 0, 0], 0);
  picture.rgb.set([0, 0, 1], 24);
  picture.cover[0] = picture.cover[8] = 1;
  const sample = stampRasterOnGrid(picture, { x0: 1, y0: 1, cell: 3, rows: 1, columns: 1 });
  assert.deepEqual([...sample.rgb], [0.5, 0, 0.5]);
  assert.equal(sample.cover[0], Math.fround(2 / 9));
});

test('a 3.4 px dry-edge blur spreads an impulse by its stated sigma', () => {
  const raster = stampRasterOf({ x0: 0, y0: 0, cell: 1, rows: 1, columns: 41 });
  raster.cover[20] = 1;
  const blurred = stampRasterBlurCover(raster, 3.4);
  const variance = blurred.reduce((sum, weight, x) => sum + weight * (x - 20) ** 2, 0);
  assert.ok(Math.abs(Math.sqrt(variance) - 3.4) < 0.07);
});
