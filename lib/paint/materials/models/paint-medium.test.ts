import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPaintCapability, PAINT_MEDIA, paintMediumCan, paintPigmentFromColor } from './paint-medium.ts';
import { paintFilm, paintLayered } from './paint-mixture.ts';
import { PAINT_BANDS, paintBandsToLinearRgb, paintHexToLinear, paintLinearToHex } from './paint-spectrum.ts';

test('a painting is held to what its medium declares: crayon lifts and burnishes but has no sheen to wait for; flat colour declares nothing', () => {
  const { watercolour, crayon } = PAINT_MEDIA;
  assert.doesNotThrow(() => checkPaintCapability(crayon, 'lift', 'g/p/erase'));
  assert.doesNotThrow(() => checkPaintCapability(crayon, 'burnish', 'g/p/lit'));
  assert.throws(() => checkPaintCapability(crayon, 'wet-conditions', "g/p/drop's wait for damp"), /g\/p\/drop's wait for damp needs 'wet-conditions', which crayon doesn't declare/);
  assert.throws(() => checkPaintCapability(watercolour, 'burnish', 'g/p/lit'), /which watercolour doesn't declare/);
  assert.throws(() => checkPaintCapability(null, 'lift', 'g/p/erase'), /which flat colour, in no medium, doesn't declare/);
  // Every medium has wetting and a sheen, crayon's too: neither makes a capability.
  assert.equal(paintMediumCan({ ...crayon, wetting: watercolour.wetting }, 'wet-conditions'), false);
});

test('a dark written in a masstone medium dries to itself, over black paper or white', () => {
  for (const medium of [PAINT_MEDIA.gouache, PAINT_MEDIA.crayon]) {
    const film = paintFilm([{ pigment: paintPigmentFromColor('#261c29', medium, PAINT_BANDS), amount: 1 }], medium, medium.body);
    for (const paper of ['#000000', '#ffffff']) {
      const dried = paintLinearToHex(paintBandsToLinearRgb(PAINT_BANDS, paintLayered(PAINT_BANDS.reflectanceOf(paintHexToLinear(paper)), [film])));
      assert.equal(dried, '#261c29', `${medium.name} over ${paper}`);
    }
  }
});
