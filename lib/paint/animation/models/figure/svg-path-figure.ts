// svg-path-figure.ts: SVG path data as regions and paths, so a traced or drawn SVG drops in. `svgPathRegions` reads
// one path: closed subpaths become regions, open ones paths to stroke.
//
// Negative space: arcs (A) are refused rather than approximated, and transforms, styles and fill rules beyond
// even-odd aren't read. A path's own data is all it takes; flatten arcs in the drawing tool first.

import type { StampPoint, StampRegion } from '#lib/paint/painting/models/stamp-region.ts';

/** Where SVG units land: a point (x, y) in the path is (place.x + x·scale, place.y + y·scale) px. */
export type SvgPathPlacement = { readonly x: number; readonly y: number; readonly scale: number };

const IDENTITY_PLACEMENT: SvgPathPlacement = { x: 0, y: 0, scale: 1 };

/** How far a flattened curve's chords may stray from it, px. */
const CURVE_TOLERANCE = 0.2;

/** Path data read as it's written: a command letter, or a finite number. */
type SvgPathToken = { readonly kind: 'command'; readonly letter: string } | { readonly kind: 'number'; readonly value: number };

const SVG_COMMAND = /[MmLlHhVvCcSsQqTtZzAa]/y, SVG_NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y, SVG_SEPARATOR = /[\s,]+/y;

/** `d` as tokens; throws where it holds anything else, naming where. */
function svgPathTokens(d: string): SvgPathToken[] {
  const tokens: SvgPathToken[] = [];
  const at = (pattern: RegExp, from: number) => { pattern.lastIndex = from; return pattern.exec(d)?.[0]; };
  for (let i = 0; i < d.length;) {
    const separator = at(SVG_SEPARATOR, i), letter = separator ? undefined : at(SVG_COMMAND, i), number = separator || letter ? undefined : at(SVG_NUMBER, i);
    if (letter) tokens.push({ kind: 'command', letter });
    else if (number !== undefined) {
      const value = Number(number);
      if (!Number.isFinite(value)) throw new Error(`svgPathRegions: "${number}" at ${i} isn't a finite number`);
      tokens.push({ kind: 'number', value });
    } else if (!separator) throw new Error(`svgPathRegions: "${d.slice(i, i + 12)}" at ${i} isn't path data`);
    i += (separator ?? letter ?? number ?? '').length;
  }
  return tokens;
}

/** The subpaths of SVG path data, flattened to px: each its points, and whether a Z closed it. */
function svgSubpaths(d: string, placement: SvgPathPlacement): { points: StampPoint[]; closed: boolean }[] {
  const tokens = svgPathTokens(d);
  const subpaths: { points: StampPoint[]; closed: boolean }[] = [];
  const px = (x: number, y: number): StampPoint => ({ x: placement.x + x * placement.scale, y: placement.y + y * placement.scale });
  let index = 0, command = '', x = 0, y = 0, startX = 0, startY = 0;
  // The last curve's second control point, for S and T's reflection; reset by any other command.
  let lastControl: { x: number; y: number; cubic: boolean } | undefined;
  let current: { points: StampPoint[]; closed: boolean } | undefined;
  const number = () => {
    const token = tokens[index++];
    if (token?.kind !== 'number') throw new Error(`svgPathRegions: path data ends or breaks where a number should be, in "${d.slice(0, 60)}"`);
    return token.value;
  };
  const lineTo = (nx: number, ny: number) => { current?.points.push(px(nx, ny)); x = nx; y = ny; };
  const curve = (controls: { x: number; y: number }[], nx: number, ny: number) => {
    const all = [{ x, y }, ...controls, { x: nx, y: ny }].map((p) => px(p.x, p.y));
    // Segments enough that no chord strays CURVE_TOLERANCE px, from the control polygon's second differences.
    const bend = Math.max(...all.slice(2).map((p, i) => Math.hypot(all[i].x - 2 * all[i + 1].x + p.x, all[i].y - 2 * all[i + 1].y + p.y)));
    const steps = Math.max(1, Math.ceil(Math.sqrt(((all.length - 1) * (all.length - 2) * bend) / (8 * CURVE_TOLERANCE))));
    for (let step = 1; step <= steps; step++) {
      const t = step / steps;
      // de Casteljau: the same arithmetic for a quadratic or a cubic.
      let level = all;
      while (level.length > 1) level = level.slice(1).map((p, i) => ({ x: level[i].x + (p.x - level[i].x) * t, y: level[i].y + (p.y - level[i].y) * t }));
      current?.points.push(level[0]);
    }
    x = nx; y = ny;
  };
  while (index < tokens.length) {
    const token = tokens[index];
    if (token.kind === 'command') { command = token.letter; index++; }
    else if (!command) throw new Error(`svgPathRegions: path data must start with a command, not ${token.value}`);
    const relative = command === command.toLowerCase(), ox = relative ? x : 0, oy = relative ? y : 0;
    const upper = command.toUpperCase();
    let control: typeof lastControl;
    switch (upper) {
      case 'M': {
        const nx = ox + number(), ny = oy + number();
        current = { points: [px(nx, ny)], closed: false };
        subpaths.push(current);
        x = startX = nx; y = startY = ny;
        // Pairs after a moveto are linetos.
        command = relative ? 'l' : 'L';
        break;
      }
      case 'L': lineTo(ox + number(), oy + number()); break;
      case 'H': lineTo(ox + number(), y); break;
      case 'V': lineTo(x, oy + number()); break;
      case 'C': {
        const c1 = { x: ox + number(), y: oy + number() }, c2 = { x: ox + number(), y: oy + number() }, nx = ox + number(), ny = oy + number();
        curve([c1, c2], nx, ny);
        control = { ...c2, cubic: true };
        break;
      }
      case 'S': {
        const c1 = lastControl?.cubic ? { x: 2 * x - lastControl.x, y: 2 * y - lastControl.y } : { x, y };
        const c2 = { x: ox + number(), y: oy + number() }, nx = ox + number(), ny = oy + number();
        curve([c1, c2], nx, ny);
        control = { ...c2, cubic: true };
        break;
      }
      case 'Q': {
        const c = { x: ox + number(), y: oy + number() }, nx = ox + number(), ny = oy + number();
        curve([c], nx, ny);
        control = { ...c, cubic: false };
        break;
      }
      case 'T': {
        const c = lastControl && !lastControl.cubic ? { x: 2 * x - lastControl.x, y: 2 * y - lastControl.y } : { x, y };
        curve([c], ox + number(), oy + number());
        control = { ...c, cubic: false };
        break;
      }
      case 'Z':
        if (current) current.closed = true;
        x = startX; y = startY;
        // A command after Z without its own moveto starts a new subpath at the closed one's start.
        current = { points: [px(x, y)], closed: false };
        subpaths.push(current);
        command = '';
        break;
      default:
        throw new Error(`svgPathRegions: "${command}" isn't read (arcs aren't); flatten it to curves first`);
    }
    lastControl = control;
  }
  return subpaths
    .map(({ points, closed }) => {
      const last = points[points.length - 1];
      // A closed subpath that returned to its start by a line ends on its first point: drop the repeat.
      const trimmed = closed && points.length > 1 && Math.hypot(last.x - points[0].x, last.y - points[0].y) < 1e-9 ? points.slice(0, -1) : points;
      return { points: trimmed, closed };
    })
    .filter(({ points, closed }) => points.length >= (closed ? 3 : 2));
}

/** One SVG path's data as px: its closed subpaths as regions, its open ones as paths. */
export function svgPathRegions(d: string, placement: SvgPathPlacement = IDENTITY_PLACEMENT): { regions: StampRegion[]; paths: StampPoint[][] } {
  const subpaths = svgSubpaths(d, placement);
  return {
    regions: subpaths.filter((s) => s.closed).map((s): StampRegion => ({ kind: 'polygon', points: s.points })),
    paths: subpaths.filter((s) => !s.closed).map((s) => s.points),
  };
}
