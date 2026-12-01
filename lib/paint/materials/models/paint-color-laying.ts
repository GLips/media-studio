// paint-color-laying.ts: what a colour written as a pigment dries to, and the colour to write for one to dry to. A
// colour is fitted as a pigment of its own (paintPigmentFromColor) whose masstone dries to it, but a film hides only
// so much: in gouache a saturated mid red shows its ground. A painter matching a picture asks for the colour that lands.

import { addToAmbientTraceSpan } from '#lib/platform/trace/models/trace-recorder.ts';
import { paintPigmentFromColor, PAINT_MEDIA } from './paint-medium.ts';
import { paintFilm, paintLayered } from './paint-mixture.ts';
import { PAINT_BANDS, paintBandsToLinearRgb, paintHexToLinear, paintLinearToHex, type PaintBandValues } from './paint-spectrum.ts';

type PaintMediumName = keyof typeof PAINT_MEDIA;

/** The linear colour a full stroke of `color`, at full strength in `medium`, dries to over a ground reflecting `under` (in PAINT_BANDS). */
function laidLinear(color: `#${string}`, medium: PaintMediumName, under: PaintBandValues): [number, number, number] {
  const own = PAINT_MEDIA[medium], pigment = paintPigmentFromColor(color, own, PAINT_BANDS);
  // A full load is the medium's body of films: a masstone fit scatters per film so that this many hide as it says.
  const film = paintFilm([{ pigment, amount: 1 }], own, own.body);
  return paintBandsToLinearRgb(PAINT_BANDS, paintLayered(under, [film]));
}

const laid = new Map<string, `#${string}`>(), laying = new Map<string, `#${string}`>();

/** What a full stroke of `color` dries to in `medium` over `under`: the colour a canvas estimate should expect. */
export function paintColorLaid(color: `#${string}`, medium: PaintMediumName, under: `#${string}`): `#${string}` {
  const key = `${medium}|${under}|${color}`, known = laid.get(key);
  if (known) return known;
  const made = paintLinearToHex(laidLinear(color, medium, PAINT_BANDS.reflectanceOf(paintHexToLinear(under))));
  laid.set(key, made);
  return made;
}

/**
 * The colour to write so a full stroke of it dries to `target` in `medium` over `under`, as near as the medium
 * reaches: a dark gouache can't dry darker than its drying scatter allows, so the darkest targets land a little light.
 */
export function paintColorLaying(target: `#${string}`, medium: PaintMediumName, under: `#${string}`): `#${string}` {
  const key = `${medium}|${under}|${target}`, known = laying.get(key);
  addToAmbientTraceSpan(known ? 'colours fitted before' : 'colours fitted', 1, 'colours');
  if (known) return known;
  const want = paintHexToLinear(target), below = PAINT_BANDS.reflectanceOf(paintHexToLinear(under)), written = [...want];
  // A fixed point: the laid colour rises with the written one in every channel, so stepping by the miss converges.
  // A round lays the written colour's hex alone, so a round reading the hex the last read lays what it laid.
  let read: `#${string}` | null = null, got: readonly number[] = [];
  for (let round = 0; round < 12; round++) {
    const hex = paintLinearToHex(written);
    if (hex !== read) [read, got] = [hex, laidLinear(hex, medium, below)];
    for (let c = 0; c < 3; c++) written[c] = Math.min(1, Math.max(0, written[c] + want[c] - got[c]));
  }
  const made = paintLinearToHex(written);
  laying.set(key, made);
  return made;
}
