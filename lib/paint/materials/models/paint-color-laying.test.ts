import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paintColorLaying } from './paint-color-laying.ts';

import { PAINT_MEDIA, paintPigmentFromColor } from './paint-medium.ts';
import { paintFilm, paintLayered } from './paint-mixture.ts';
import { PAINT_BANDS, paintBandsToLinearRgb, paintHexToLinear, paintLinearToHex } from './paint-spectrum.ts';

const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
const near = (got: string, want: string, within: number) =>
  assert.ok(channels(got).every((v, c) => Math.abs(v - channels(want)[c]) <= within), `${got} for ${want}`);

test('the colour to write for a mid red over a brown ground lands the red, where the red itself shows the ground', () => {
  const ground = '#846155', red = '#5f283e';
  const medium = PAINT_MEDIA.gouache, pigment = paintPigmentFromColor(paintColorLaying(red, 'gouache', ground), medium, PAINT_BANDS);
  const film = paintFilm([{ pigment, amount: 1 }], medium, medium.body);
  const reflection = paintLayered(PAINT_BANDS.reflectanceOf(paintHexToLinear(ground)), [film]);
  near(paintLinearToHex(paintBandsToLinearRgb(PAINT_BANDS, reflection)), red, 1);
});
