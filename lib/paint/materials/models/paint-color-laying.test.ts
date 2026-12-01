import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paintColorLaid, paintColorLaying } from './paint-color-laying.ts';

const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
const near = (got: string, want: string, within: number) =>
  assert.ok(channels(got).every((v, c) => Math.abs(v - channels(want)[c]) <= within), `${got} for ${want}`);

test('the colour to write for a mid red over a brown ground lands the red, where the red itself shows the ground', () => {
  const ground = '#846155', red = '#5f283e';
  assert.ok(channels(paintColorLaid(red, 'gouache', ground)).some((v, c) => Math.abs(v - channels(red)[c]) > 2));
  near(paintColorLaid(paintColorLaying(red, 'gouache', ground), 'gouache', ground), red, 1);
});
