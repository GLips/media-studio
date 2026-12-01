// subject-picture.ts: a subject seen as a picture: at each surface sample, the colour of what shows there (a region
// feature's material over its part's), shaded by light; authored lines (brows, lids, mouth) thin and dark. A look reads
// it as the reference it paints toward. A shade maps material and light to colour, so a card grades each material.
//
// Negative space: no cast shadows, reflections or texture; drawn edges (outlines, creases) are left to the painter.

import { stampRasterOf, type StampRaster } from '#lib/paint/painting/models/stamp-raster.ts';
import { stampRingsScan } from '#lib/paint/painting/models/stamp-region.ts';
import type { SubjectWithEvidence } from './subject-check.ts';
import type { SubjectVector3 } from './subject-evidence.ts';
import { subjectMaterialOf, type Subject, type SubjectMaterial, type SubjectPart } from './subject.ts';

/** A subject's picture on its surface layout, covered where it shows; `part`: per sample, the index in its parts of the part showing there, -1 for none. */
export type SubjectPicture = StampRaster & { readonly part: Int16Array };

/** How lit a sample is with no light reaching it: the room's bounce, so a shadow keeps its colour. */
const AMBIENT = 0.36;

/** A material's colour (sRGB 0..1) at `light`, 0 in no light to 1 in the full key, at page point `at`. */
export type SubjectPictureShade = (material: SubjectMaterial, light: number, at: { readonly x: number; readonly y: number }) => readonly [number, number, number];

const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16) / 255;

/** The default shade: the material's own colour, dimmed to the ambient where no light reaches. */
export const subjectPictureLocalShade: SubjectPictureShade = ({ localColor }, light) => {
  const lit = AMBIENT + (1 - AMBIENT) * light;
  return [Math.min(1, channel(localColor, 1) * lit), Math.min(1, channel(localColor, 3) * lit), Math.min(1, channel(localColor, 5) * lit)];
};

const facing = (normals: Float32Array, at: number, { x, y, z }: SubjectVector3) => normals[3 * at] * x + normals[3 * at + 1] * y + normals[3 * at + 2] * z;
const smooth = (t: number) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};

/** How wide an authored line shows, px. */
const LINE_PX = 1.8;

/** The quad a segment from `a` to `b` sweeps `width` px wide. */
function lineQuad(a: { x: number; y: number }, b: { x: number; y: number }, width: number) {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = (-(b.y - a.y) / length) * width / 2, ny = ((b.x - a.x) / length) * width / 2;
  return [{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }];
}

const pictures = new WeakMap<Subject, WeakMap<SubjectPictureShade, SubjectPicture>>();

/** `subject`'s picture with each material shaded by `shade`, worked out once per subject and shade. */
export function subjectPicture(subject: SubjectWithEvidence<'surface' | 'illumination'>, shade: SubjectPictureShade = subjectPictureLocalShade): SubjectPicture {
  const byShade = pictures.get(subject) ?? pictures.set(subject, new WeakMap()).get(subject)!, known = byShade.get(shade);
  if (known) return known;
  const { layout, coverage, normals } = subject.surface, { key, fills, terminator } = subject.illumination;
  const count = layout.columns * layout.rows, part = new Int16Array(count).fill(-1), material: SubjectMaterial[] = [];
  const { rgb, cover } = stampRasterOf(layout);
  [...subject.parts.values()].forEach((one: SubjectPart, index) => {
    if (one.visibility.kind === 'hidden') return;
    const own = subjectMaterialOf(subject, one);
    stampRingsScan(one.visibility.geometry.rings, layout, (at) => {
      part[at] = index;
      material[at] = own;
    });
  });
  for (const feature of subject.features.values()) {
    if (feature.kind !== 'region' || feature.visibility.kind === 'hidden') continue;
    const own = subjectMaterialOf(subject, feature);
    stampRingsScan(feature.visibility.geometry.rings, layout, (at) => (material[at] = own));
  }
  for (let at = 0; at < count; at++) {
    if (!(coverage[at] > 0) || part[at] < 0) continue;
    cover[at] = 1;
    const lambert = Math.max(0, facing(normals, at, key.direction));
    // A toon's terminator bands the key softly; with none, the key falls off as a Lambert does.
    const keyed = terminator === undefined ? lambert : smooth((lambert - terminator) / 0.35 + 0.5);
    const light = key.intensity * keyed + fills.reduce((sum, fill) => sum + 0.5 * fill.intensity * Math.max(0, facing(normals, at, fill.direction)), 0);
    rgb.set(shade(material[at], Math.min(1, light), { x: layout.x0 + (at % layout.columns) * layout.cell, y: layout.y0 + Math.floor(at / layout.columns) * layout.cell }), 3 * at);
  }
  for (const feature of subject.features.values()) {
    if (feature.kind !== 'path' || feature.line !== 'authored' || feature.visibility.kind === 'hidden') continue;
    const own = subjectMaterialOf(subject, feature);
    for (const run of feature.visibility.geometry.runs) {
      const points = run.closed ? [...run.points, run.points[0]] : run.points;
      stampRingsScan(points.slice(1).map((b, k) => lineQuad(points[k], b, LINE_PX)), layout, (at) => {
        if (!(cover[at] > 0)) return;
        const dark = shade(own, 0, { x: layout.x0 + (at % layout.columns) * layout.cell, y: layout.y0 + Math.floor(at / layout.columns) * layout.cell });
        rgb.set([0.45 * dark[0], 0.45 * dark[1], 0.45 * dark[2]], 3 * at);
      });
    }
  }
  const picture = { grid: layout, rgb, cover, part };
  byShade.set(shade, picture);
  return picture;
}
