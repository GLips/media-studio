// technique-stroke-field.ts: which way a painter pulls a stroke at a point of a subject, after Hertzmann and Zorin's
// direction fields (2000) and the 2D oil cel's lay. Where the picture has an edge, along it; where the form turns from
// the eye, around it (across its normal's tilt, so a limb or a pleat is stroked along its length); where it faces the
// eye, a lay of its own that drifts slowly across the surface, shared by neighbouring marks and turned to a frame's
// axis when the mark has one. Each mark then turns by its own seed, so no two lie parallel.

import { stampRasterIndex, type StampRaster } from '#lib/paint/painting/models/stamp-raster.ts';
import type { SubjectWithEvidence } from '#lib/paint/subject/models/subject-check.ts';
import type { SubjectSurfaceAddress } from '#lib/paint/subject/models/subject-evidence.ts';
import type { SubjectFrameBasis } from '#lib/paint/subject/models/subject-frame.ts';
import { stampEdgeNoise } from '#lib/paint/painting/models/stamp-area.ts';
import { techniquePictureSurface } from './technique-surface-sites.ts';
import { seededRandom } from '#lib/picture/motion/models/random.ts';

type Point = { readonly x: number; readonly y: number };

/** The angle (radians, page space, y down) to pull a mark through `page`, turned by its own `seed`; along `frame`'s x axis where the form is quiet. */
export type TechniqueStrokeField = (page: Point, seed: string, frame?: SubjectFrameBasis) => number;

const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** A stroke has no head or tail, so angles blend as doubled vectors: 0 and π are one direction. */
function towardAxial(from: number, to: number, weight: number): number {
  const x = (1 - weight) * Math.cos(2 * from) + weight * Math.cos(2 * to), y = (1 - weight) * Math.sin(2 * from) + weight * Math.sin(2 * to);
  return Math.atan2(y, x) / 2;
}

/**
 * The edge through (x, y) as a structure tensor over a 5 × 5 px window: the direction along it and how sharp it is.
 * A thin line's two sides cancel in a single central difference at its middle; their squared gradients don't.
 */
function edgeAt(luma: (x: number, y: number) => number, x: number, y: number): { readonly along: number; readonly strength: number } {
  let xx = 0, xy = 0, yy = 0;
  for (let dy = -1.5; dy <= 1.5; dy += 1.5) {
    for (let dx = -1.5; dx <= 1.5; dx += 1.5) {
      const gx = luma(x + dx + 1.5, y + dy) - luma(x + dx - 1.5, y + dy), gy = luma(x + dx, y + dy + 1.5) - luma(x + dx, y + dy - 1.5);
      xx += gx * gx / 9; xy += gx * gy / 9; yy += gy * gy / 9;
    }
  }
  // The tensor's eigenvalue gap is the edge's squared contrast, less what a corner or a noisy patch spreads both ways.
  const across = Math.atan2(2 * xy, xx - yy) / 2, strength = Math.sqrt(Math.sqrt((xx - yy) ** 2 + 4 * xy * xy));
  return { along: across + Math.PI / 2, strength };
}

/** Page-space angle in radians for a flat passage. The lay turns slowly across the material about `baseAngle`, which defaults to a pull up and right. */
export function techniqueQuietLay(address: SubjectSurfaceAddress | undefined, baseAngle = -0.47): number {
  if (!address) return baseAngle;
  const { rest: [x, y, z], extent } = address, scale = 6 / extent;
  return baseAngle + 1.05 * stampEdgeNoise(x * scale, (y + z) * scale, 8);
}

/** `subject`'s stroke field, its edges read from `reference` unblurred (a blurred one moves every edge to the middle of a passage). */
export function techniqueStrokeField(subject: SubjectWithEvidence<'surface'>, reference: StampRaster): TechniqueStrokeField {
  const { layout, coverage, normals } = subject.surface, projector = techniquePictureSurface(reference, subject.surface).projector!;
  const luma = (x: number, y: number) => {
    const at = stampRasterIndex(reference, x, y);
    return at < 0 ? 0 : 0.25 * reference.rgb[3 * at] + 0.58 * reference.rgb[3 * at + 1] + 0.17 * reference.rgb[3 * at + 2];
  };
  return ({ x, y }, seed, frame) => {
    const quiet = techniqueQuietLay(projector.addressAt({ x, y }), frame && Math.atan2(frame.xAxis.y, frame.xAxis.x));
    const i = Math.round((x - layout.x0) / layout.cell), j = Math.round((y - layout.y0) / layout.cell), at = j * layout.columns + i;
    let angle = quiet;
    if (i >= 0 && j >= 0 && i < layout.columns && j < layout.rows && coverage[at] > 0) {
      const nx = normals[3 * at], ny = normals[3 * at + 1];
      angle = towardAxial(angle, Math.atan2(ny, nx) + Math.PI / 2, smoothstep(0.3, 0.6, Math.hypot(nx, ny)));
    }
    const edge = edgeAt(luma, x, y);
    angle = towardAxial(angle, edge.along, smoothstep(0.06, 0.18, edge.strength));
    return angle + 0.35 * (seededRandom(seed)() - 0.5);
  };
}
