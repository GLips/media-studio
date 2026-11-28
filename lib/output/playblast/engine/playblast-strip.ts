// playblast-strip.ts: a playblast's still strip, for judging motion from one image. For each actor marked in the take,
// it draws an onion skin of every exposure over the shot's still background, with each tracked part's trail, then a
// tile per exposure: its drawing with the one before ghosted under it, the trails so far, the frames it holds, the
// score rows supplying it, and a ring on any part a finding names, red for an error and amber for a warning. Node only.
//
// sharp draws it, with SVG for the lines and words (contact-sheet.ts says why not ffmpeg).
import sharp from 'sharp';
import type { PlayblastActorTake, PlayblastExposure } from '../models/playblast-exposures.ts';
import type { ActingPoint } from '#lib/picture/film/models/acting-marks.ts';

/** A tile's width at most, px: six across reads at a glance and keeps the strip under ~2000 px wide. */
const TILE_MAX_W = 320;
/** A tile's height at most, px, for a tall actor. */
const TILE_MAX_H = 360;
const COLUMNS = 6;
const LINE_H = 17, FONT = 13, PAD = 8;
const BACKDROP = { r: 0x1e, g: 0x1c, b: 0x1b };
/** Each tracked part's trail colour, in the order parts are first named. */
const TRAIL_COLOURS = ['#4fd1ff', '#ffb547', '#8dff7a', '#ff7ae0', '#c9a3ff', '#ffffff'];
const FINDING_COLOURS = { error: '#ff3b30', warn: '#ffb020' } as const;
/** How strongly the exposure before shows under a tile. */
const GHOST = 0.35;
/** A pixel this far (summed over RGB) from the take's still background is the actor's. */
const ACTOR_DIFFERENCE = 54;

/** A frame's crop, as raw RGB. */
type Crop = { data: Buffer; w: number; h: number };

/**
 * Writes the strip of `takes` to `out` (a PNG), reading each frame of the take from `frameFile` (the playblast's own
 * pixels, `scale` of the video's size, `frame` px). Returns `out`, or null when no actor was marked.
 */
export async function writePlayblastStrip(takes: readonly PlayblastActorTake[], { frameFile, scale, frame, out }: {
  frameFile: (frame: number) => string; scale: number; frame: { width: number; height: number }; out: string;
}): Promise<string | null> {
  if (!takes.length) return null;
  const sections = await Promise.all(takes.map((take) => actorSection(take, frameFile, scale, frame)));
  const width = Math.max(...sections.map((s) => s.width)), height = sections.reduce((sum, s) => sum + s.height, 0);
  let top = 0;
  const layers = sections.flatMap((section) => {
    const placed = section.layers.map((layer) => ({ ...layer, top: layer.top + top }));
    top += section.height;
    return placed;
  });
  await sharp({ create: { width, height, channels: 3, background: BACKDROP } }).composite(layers).png().toFile(out);
  return out;
}

type Layer = { input: Buffer; left: number; top: number };

async function actorSection(take: PlayblastActorTake, frameFile: (frame: number) => string, scale: number, frame: { width: number; height: number }): Promise<{ width: number; height: number; layers: Layer[] }> {
  const { crop, exposures, actor } = take;
  // Edges scaled and clamped apiece: rounding an edge and a size apart can run a pixel past the frame.
  const x0 = Math.min(frame.width - 1, Math.floor(crop.x * scale)), y0 = Math.min(frame.height - 1, Math.floor(crop.y * scale));
  const x1 = Math.max(x0 + 1, Math.min(frame.width, Math.ceil((crop.x + crop.w) * scale)));
  const y1 = Math.max(y0 + 1, Math.min(frame.height, Math.ceil((crop.y + crop.h) * scale)));
  const region = { left: x0, top: y0, width: x1 - x0, height: y1 - y0 };
  const crops = await Promise.all(exposures.map(async ({ from }) => {
    const { data, info } = await sharp(frameFile(from)).extract(region).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data, w: info.width, h: info.height };
  }));
  const fit = Math.min(TILE_MAX_W / crop.w, TILE_MAX_H / crop.h), tileW = Math.round(crop.w * fit), tileH = Math.round(crop.h * fit);
  const columns = Math.min(COLUMNS, exposures.length), names = [...new Set(exposures.flatMap((e) => Object.keys(e.parts)))];
  const colour = (part: string) => TRAIL_COLOURS[names.indexOf(part) % TRAIL_COLOURS.length];
  const toTile = (overviewFit: number) => ([x, y]: ActingPoint): ActingPoint => [(x - crop.x) * overviewFit, (y - crop.y) * overviewFit];

  const width = columns * (tileW + PAD) + PAD;
  const layers: Layer[] = [];
  const title = `${actor}: frames ${exposures[0].from}–${exposures.at(-1)!.to}, ${exposures.length} exposures. Trails: ${names.join(', ') || 'none marked'}`;
  layers.push({ input: textSvg([{ text: title, colour: '#f2efe9', bold: true }], width), left: 0, top: PAD });
  let top = PAD + LINE_H + PAD;

  // The onion skin: every exposure over the take's still background, as wide as the tiles below.
  const overviewFit = Math.min((width - 2 * PAD) / crop.w, 2 * TILE_MAX_H / crop.h), overW = Math.round(crop.w * overviewFit), overH = Math.round(crop.h * overviewFit);
  const onion = onionSkin(crops);
  const at = toTile(overviewFit);
  const overlay = trailSvg(overW, overH, names.map((part) => ({
    colour: colour(part),
    points: exposures.flatMap((e) => e.parts[part] ?? []).map(at),
    dots: exposures.flatMap((e, i) => (e.parts[part]?.[0] ? [{ at: at(e.parts[part][0]), label: String(i + 1) }] : [])),
  })), exposures.flatMap((e) => ringsOf(e, at)));
  layers.push({ input: await sharp(onion.data, { raw: { width: onion.w, height: onion.h, channels: 3 } }).resize(overW, overH).composite([{ input: overlay }]).png().toBuffer(), left: PAD, top });
  top += overH + PAD;

  // A tile per exposure: its drawing, the one before ghosted under it, the trails up to it.
  const tileFit = tileW / crop.w, tileAt = toTile(tileFit);
  const labels = exposures.map((e, i) => exposureLabel(i, e, tileW));
  const labelLines = Math.max(...labels.map(lines => lines.length));
  const cellH = tileH + labelLines * LINE_H + 2 * PAD;
  const tiles = await Promise.all(exposures.map(async (exposure, i): Promise<Layer[]> => {
    const left = PAD + (i % columns) * (tileW + PAD), cellTop = top + Math.floor(i / columns) * cellH;
    const picture = i > 0 ? ghosted(crops[i], crops[i - 1]) : crops[i];
    const trails = trailSvg(tileW, tileH, names.map((part) => ({
      colour: colour(part),
      points: exposures.slice(0, i + 1).flatMap((e) => e.parts[part] ?? []).map(tileAt),
      dots: (exposure.parts[part]?.[0] ? [{ at: tileAt(exposure.parts[part][0]), label: '' }] : []),
    })), ringsOf(exposure, tileAt), frameColourOf(exposure));
    return [
      { input: await sharp(picture.data, { raw: { width: picture.w, height: picture.h, channels: 3 } }).resize(tileW, tileH).composite([{ input: trails }]).png().toBuffer(), left, top: cellTop },
      { input: textSvg(labels[i], tileW), left, top: cellTop + tileH + 2 },
    ];
  }));
  layers.push(...tiles.flat());
  const rows = Math.ceil(exposures.length / columns);
  return { width, height: top + rows * cellH + PAD, layers };
}

/** An exposure's label: its number and frames, the score row behind each column, and its failures. */
function exposureLabel(i: number, { from, to, rows, failures }: PlayblastExposure, width: number) {
  const held = to - from + 1;
  return [
    { text: `#${i + 1}  f ${from === to ? from : `${from}–${to}`}  (${held} ${held === 1 ? 'frame' : 'frames'})`, colour: '#f2efe9', bold: true },
    ...Object.entries(rows).map(([column, row]) => ({ text: `${column}: ${row}`, colour: '#c9c2b8', bold: false })),
    ...failures.flatMap(({ part, text, severity }) => {
      const lines = [`${severity === 'warn' ? '!' : '✗'} ${part}`];
      for (const word of text.split(' ')) {
        const last = lines.length - 1, next = `${lines[last]} ${word}`;
        if (next.length * FONT * 0.62 > width - PAD) lines.push(word);
        else lines[last] = next;
      }
      return lines.map(line => ({ text: line, colour: FINDING_COLOURS[severity ?? 'error'], bold: true }));
    }),
  ];
}

/** A ring on each part a finding of `exposure` names, at the part's place on its first frame, in the finding's colour. */
const ringsOf = (exposure: PlayblastExposure, at: (p: ActingPoint) => ActingPoint): Ring[] =>
  exposure.failures.flatMap(({ part, severity }) => (exposure.parts[part]?.[0] ? [{ at: at(exposure.parts[part][0]), colour: FINDING_COLOURS[severity ?? 'error'] }] : []));

type Ring = { readonly at: ActingPoint; readonly colour: string };

/** The colour framing a tile: an error's if it has one, else a warning's, else none. */
const frameColourOf = ({ failures }: PlayblastExposure): string | undefined => {
  if (!failures.length) return undefined;
  return failures.some(f => f.severity !== 'warn') ? FINDING_COLOURS.error : FINDING_COLOURS.warn;
};

/** `current` with `before` laid under it at GHOST: an onion skin of one drawing back. */
function ghosted(current: Crop, before: Crop): Crop {
  const data = Buffer.alloc(current.data.length);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(current.data[i] * (1 - GHOST) + before.data[i] * GHOST);
  return { ...current, data };
}

/**
 * Every crop's actor over the take's still background, each pixel's median across the crops: where a crop differs
 * from it, that's the actor, laid on fainter the earlier the exposure, so the order reads from the fade.
 */
function onionSkin(crops: readonly Crop[]): Crop {
  const [{ w, h }] = crops, n = crops.length, out = Buffer.alloc(w * h * 3), values = new Uint8Array(n);
  for (let i = 0; i < out.length; i++) {
    for (let k = 0; k < n; k++) values[k] = crops[k].data[i];
    values.sort();
    out[i] = values[n >> 1];
  }
  const median = Buffer.from(out);
  for (const [k, { data }] of crops.entries()) {
    const alpha = n === 1 ? 1 : 0.3 + 0.7 * (k / (n - 1));
    for (let p = 0; p < w * h * 3; p += 3) {
      const difference = Math.abs(data[p] - median[p]) + Math.abs(data[p + 1] - median[p + 1]) + Math.abs(data[p + 2] - median[p + 2]);
      if (difference < ACTOR_DIFFERENCE) continue;
      for (let c = 0; c < 3; c++) out[p + c] = Math.round(out[p + c] * (1 - alpha) + data[p + c] * alpha);
    }
  }
  return { data: out, w, h };
}

type Trail = { colour: string; points: readonly ActingPoint[]; dots: readonly { at: ActingPoint; label: string }[] };

const svgPoint = ([x, y]: ActingPoint) => `${x.toFixed(1)},${y.toFixed(1)}`;

function trailSvg(w: number, h: number, trails: readonly Trail[], rings: readonly Ring[], frame?: string): Buffer {
  const body = [
    ...trails.flatMap(({ colour, points, dots }) => [
      points.length > 1 ? `<polyline points="${points.map(svgPoint).join(' ')}" fill="none" stroke="${colour}" stroke-width="1.5" stroke-opacity="0.85"/>` : '',
      ...dots.map(({ at: [x, y], label }) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="${colour}" stroke="#000" stroke-width="0.8"/>`
        + (label ? `<text x="${(x + 5).toFixed(1)}" y="${(y - 4).toFixed(1)}" font-family="Helvetica, Arial, sans-serif" font-size="11" fill="${colour}" stroke="#000" stroke-width="0.4">${label}</text>` : '')),
    ]),
    ...rings.map(({ at: [x, y], colour }) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="14" fill="none" stroke="${colour}" stroke-width="3"/>`),
    frame ? `<rect x="1.5" y="1.5" width="${w - 3}" height="${h - 3}" fill="none" stroke="${frame}" stroke-width="3"/>` : '',
  ];
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body.join('')}</svg>`);
}

function textSvg(lines: readonly { text: string; colour: string; bold: boolean }[], w: number): Buffer {
  const body = lines.map(({ text, colour, bold }, i) =>
    `<text x="2" y="${(i + 1) * LINE_H - 4}" font-family="Helvetica, Arial, sans-serif" font-size="${FONT}" font-weight="${bold ? 'bold' : 'normal'}" fill="${colour}">${escapeXml(text)}</text>`);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${lines.length * LINE_H + 2}">${body.join('')}</svg>`);
}

const escapeXml = (text: string) => text.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

