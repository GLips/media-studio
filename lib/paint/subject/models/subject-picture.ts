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

/** A material's colour (sRGB 0..1) at `light` (half-Lambert: 0 facing away from the key, ½ edge-on, 1 facing it), at page point `at`. */
export type SubjectPictureShade = (material: SubjectMaterial, light: number, at: { readonly x: number; readonly y: number }) => readonly [number, number, number];

const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16) / 255;

/** The default shade: the material's own colour, dimmed to the ambient where no light reaches. */
export const subjectPictureLocalShade: SubjectPictureShade = ({ localColor }, light) => {
  const lit = AMBIENT + (1 - AMBIENT) * light;
  return [Math.min(1, channel(localColor, 1) * lit), Math.min(1, channel(localColor, 3) * lit), Math.min(1, channel(localColor, 5) * lit)];
};

const facing = (normals: Float32Array, at: number, { x, y, z }: SubjectVector3) => normals[3 * at] * x + normals[3 * at + 1] * y + normals[3 * at + 2] * z;

/** How wide an authored line shows, px, and how dark against its material in no light. */
const LINE_PX = 1.8, LINE_DARK = 0.45;
/** Coverage samples per surface sample, per axis: odd, so one sits at the sample itself. */
const SUB = 3;

/** The quad a segment from `a` to `b` sweeps `width` px wide. */
function lineQuad(a: { x: number; y: number }, b: { x: number; y: number }, width: number) {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = (-(b.y - a.y) / length) * width / 2, ny = ((b.x - a.x) / length) * width / 2;
  return [{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }];
}

const darkened = ([r, g, b]: readonly [number, number, number]) => [LINE_DARK * r, LINE_DARK * g, LINE_DARK * b] as const;

const pictures = new WeakMap<Subject, WeakMap<SubjectPictureShade, SubjectPicture>>();

/** `subject`'s picture with each material shaded by `shade`, worked out once per subject and shade. */
export function subjectPicture(subject: SubjectWithEvidence<'surface' | 'illumination'>, shade: SubjectPictureShade = subjectPictureLocalShade): SubjectPicture {
  const byShade = pictures.get(subject) ?? pictures.set(subject, new WeakMap()).get(subject)!, known = byShade.get(shade);
  if (known) return known;
  const { layout, coverage, normals } = subject.surface, { key, fills } = subject.illumination;
  const count = layout.columns * layout.rows, part = new Int16Array(count).fill(-1), { rgb, cover } = stampRasterOf(layout);
  // Parts, regions and lines are laid on a grid of SUB × SUB per sample, so a boundary or a line crossing a sample
  // blends its colours by the share of it each covers, where one sample per cell would step at the cell.
  const fine = { x0: layout.x0 - (layout.cell * (SUB - 1)) / (2 * SUB), y0: layout.y0 - (layout.cell * (SUB - 1)) / (2 * SUB), cell: layout.cell / SUB, columns: SUB * layout.columns, rows: SUB * layout.rows };
  const materials: SubjectMaterial[] = [], fineMaterial = new Int16Array(fine.columns * fine.rows).fill(-1), finePart = new Int16Array(fineMaterial.length).fill(-1);
  const fineLine = new Int16Array(fineMaterial.length).fill(-1);
  const indexOf = (material: SubjectMaterial) => (materials.includes(material) ? materials.indexOf(material) : materials.push(material) - 1);
  [...subject.parts.values()].forEach((one: SubjectPart, index) => {
    if (one.visibility.kind === 'hidden') return;
    const own = indexOf(subjectMaterialOf(subject, one));
    stampRingsScan(one.visibility.geometry.rings, fine, (at) => {
      finePart[at] = index;
      fineMaterial[at] = own;
    });
  });
  for (const feature of subject.features.values()) {
    if (feature.kind === 'region' && feature.visibility.kind !== 'hidden') {
      const own = indexOf(subjectMaterialOf(subject, feature));
      stampRingsScan(feature.visibility.geometry.rings, fine, (at) => (fineMaterial[at] = own));
    }
    if (feature.kind !== 'path' || feature.line !== 'authored' || feature.visibility.kind === 'hidden') continue;
    const own = indexOf(subjectMaterialOf(subject, feature));
    for (const run of feature.visibility.geometry.runs) {
      const points = run.closed ? [...run.points, run.points[0]] : run.points;
      // One quad at a time: scanned together, two overlapping at a joint read even-odd as a hole.
      points.slice(1).forEach((b, k) => stampRingsScan([lineQuad(points[k], b, LINE_PX)], fine, (at) => (fineLine[at] = own)));
    }
  }
  const shown = new Float32Array(3);
  for (let at = 0; at < count; at++) {
    if (!(coverage[at] > 0)) continue;
    const i = at % layout.columns, j = Math.floor(at / layout.columns), where = { x: layout.x0 + i * layout.cell, y: layout.y0 + j * layout.cell };
    // Half-Lambert, ignoring a toon's terminator: a painter models the whole turn of a form, and a banded key leaves
    // everything lit at one flat value.
    const keyed = 0.5 * (1 + facing(normals, at, key.direction));
    const light = Math.min(1, key.intensity * keyed + fills.reduce((sum, fill) => sum + 0.5 * fill.intensity * Math.max(0, facing(normals, at, fill.direction)), 0));
    const shades = new Map<number, readonly [number, number, number]>(), darks = new Map<number, readonly [number, number, number]>();
    let inside = 0, centrePart = -1;
    shown.fill(0);
    for (let b = 0; b < SUB; b++) {
      for (let a = 0; a < SUB; a++) {
        const sub = (SUB * j + b) * fine.columns + SUB * i + a;
        if (finePart[sub] < 0) continue;
        inside++;
        // The part the sample names is the one at its centre, else the first a sub-sample finds.
        if (centrePart < 0 || (a === (SUB - 1) / 2 && b === (SUB - 1) / 2)) centrePart = finePart[sub];
        const line = fineLine[sub], m = fineMaterial[sub];
        const colour = line >= 0
          ? darks.get(line) ?? darks.set(line, darkened(shade(materials[line], 0, where))).get(line)!
          : shades.get(m) ?? shades.set(m, shade(materials[m], light, where)).get(m)!;
        for (let c = 0; c < 3; c++) shown[c] += colour[c];
      }
    }
    if (!inside) continue;
    cover[at] = inside / (SUB * SUB);
    part[at] = centrePart;
    rgb.set([shown[0] / inside, shown[1] / inside, shown[2] / inside], 3 * at);
  }
  const picture = { grid: layout, rgb, cover, part };
  byShade.set(shade, picture);
  return picture;
}
