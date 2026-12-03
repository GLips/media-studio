import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stampRasterOf } from '#lib/paint/painting/models/stamp-raster.ts';
import type { SubjectWithEvidence } from '#lib/paint/subject/models/subject-check.ts';
import { techniqueStrokeField } from './technique-stroke-field.ts';

/** A 40 × 40 surface whose normal tilts left to right across x < 20 (a cylinder's side) and faces the eye beyond. */
function surface() {
  const columns = 40, rows = 40, size = columns * rows, normals = new Float32Array(3 * size);
  for (let at = 0; at < size; at++) {
    const tilt = at % columns < 20 ? 0.8 : 0;
    [normals[3 * at], normals[3 * at + 1], normals[3 * at + 2]] = [tilt, 0, Math.sqrt(1 - tilt * tilt)];
  }
  return { convention: 'view-x-right-y-down-z-toward-viewer', layout: { x0: 0, y0: 0, cell: 1, columns, rows }, coverage: new Float32Array(size).fill(1), normals, depth: new Float32Array(size).fill(100) } as const;
}
// SAFETY: the field reads only the surface.
const subject = { surface: surface() } as unknown as SubjectWithEvidence<'surface'>;
const axial = (angle: number) => Math.abs(Math.cos(angle));

test('a stroke runs along a form turning from the eye, and along an edge the picture draws', () => {
  const flat = stampRasterOf({ x0: 0, y0: 0, cell: 1, columns: 40, rows: 40 }, [0.5, 0.5, 0.5]);
  // A normal tilting along x is a form curving across x: its strokes run down y, as along a limb.
  assert.ok(axial(techniqueStrokeField(subject, flat)({ x: 10, y: 20 }, 'a')) < 0.25);
  const edged = stampRasterOf({ x0: 0, y0: 0, cell: 1, columns: 40, rows: 40 }, [0.5, 0.5, 0.5]);
  for (let at = 0; at < 1600; at++) if (Math.floor(at / 40) < 25) edged.rgb.fill(0.1, 3 * at, 3 * at + 3);
  // A horizontal edge at y = 25 on the quiet side: strokes run along it, across x.
  assert.ok(axial(techniqueStrokeField(subject, edged)({ x: 30, y: 25 }, 'a')) > 0.9);
});

test('neighbouring marks in a quiet passage share a lay, each turned a little by its own seed', () => {
  const field = techniqueStrokeField(subject, stampRasterOf({ x0: 0, y0: 0, cell: 1, columns: 40, rows: 40 }, [0.5, 0.5, 0.5]));
  const angles = ['a', 'b', 'c', 'd'].map((seed) => field({ x: 30, y: 20 }, seed));
  assert.ok(new Set(angles).size === 4 && Math.max(...angles) - Math.min(...angles) < 0.36);
});

test('a mark on a thin drawn line runs along it, though its two sides cancel at its middle', () => {
  const lined = stampRasterOf({ x0: 0, y0: 0, cell: 1, columns: 40, rows: 40 }, [0.8, 0.8, 0.8]);
  // A dark line two px thick along y = 25, crossing the quiet side.
  for (let at = 0; at < 1600; at++) if (Math.abs(Math.floor(at / 40) - 25.5) < 1) lined.rgb.fill(0.1, 3 * at, 3 * at + 3);
  assert.ok(axial(techniqueStrokeField(subject, lined)({ x: 30, y: 25.5 }, 'a')) > 0.9);
});
