import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SubjectWithEvidence } from './subject-check.ts';
import { subjectVisible } from './subject-geometry.ts';
import { subjectPicture } from './subject-picture.ts';
import { defineSubject } from './subject.ts';

/** A 30 × 30 px subject facing the eye, one part over x < 20.2 (off the sample grid), a dark line slanting across it. */
function slanted() {
  const columns = 30, size = columns * columns, normals = new Float32Array(3 * size);
  for (let at = 0; at < size; at++) normals[3 * at + 2] = 1;
  const card = subjectVisible({ rings: [[{ x: 0, y: 0 }, { x: 20.2, y: 0 }, { x: 20.2, y: 30 }, { x: 0, y: 30 }]] } as const);
  const convention = 'view-x-right-y-down-z-toward-viewer';
  return defineSubject({
    id: 'card', materials: [{ id: 'paper', localColor: '#ffffff' }], parts: [{ id: 'card', material: 'paper', visibility: card }], silhouette: card,
    features: [{ kind: 'path', id: 'line', owner: 'card', line: 'authored', visibility: subjectVisible({ runs: [{ points: [{ x: 2, y: 5 }, { x: 18, y: 9 }], closed: false }] }) }],
    surface: { convention, layout: { x0: 0, y0: 0, cell: 1, columns, rows: columns }, coverage: new Float32Array(size).fill(1), normals, depth: new Float32Array(size).fill(100),
      part: Int16Array.from({ length: size }, (_, k) => (k % columns <= 20 ? 0 : -1)), restPosition: new Float32Array(3 * size) },
    illumination: { convention, key: { direction: { x: 0, y: 0, z: 1 }, intensity: 1 }, fills: [] },
  }) as SubjectWithEvidence<'surface' | 'illumination'>;
}

const at = (x: number, y: number) => y * 30 + x;

test('a part edge and a drawn line between samples blend by the share of each sample they cover', () => {
  const picture = subjectPicture(slanted());
  // The sample at x = 20 spans 19.5..20.5: the edge at 20.2 leaves it partly covered, neither none nor all.
  assert.ok(picture.cover[at(20, 15)] > 0.2 && picture.cover[at(20, 15)] < 0.8);
  assert.equal(picture.cover[at(19, 15)], 1);
  // A shallow line greys its samples by degree along its length, where stepping it would leave only white and dark.
  const greys = new Set(Array.from({ length: 16 }, (_, k) => picture.rgb[3 * at(2 + k, 7)].toFixed(2)));
  assert.ok(greys.size > 4, [...greys].join(', '));
});
