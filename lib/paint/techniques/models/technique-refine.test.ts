import { withPaintingCanvases } from '#lib/paint/document/models/painting-canvas.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineSubject } from '#lib/paint/subject/models/subject.ts';
import { subjectVisible } from '#lib/paint/subject/models/subject-geometry.ts';
import { stampRasterBlur, stampRasterOf } from '#lib/paint/painting/models/stamp-raster.ts';
import { techniqueRefineDraw, techniqueRefineStrokes, techniqueStillReference } from './technique-refine.ts';
import { techniqueSheets } from './technique-planes.ts';
import { defineTechnique } from './paint-technique.ts';

/** A 60 × 40 still: a red left half on a cream right half. */
const still = new Uint8Array(60 * 40 * 4).map((_, k) => {
  const at = Math.floor(k / 4), c = k % 4, left = at % 60 < 30;
  return c === 3 ? 255 : left ? [200, 40, 40][c] : [250, 240, 220][c];
});
const reference = techniqueStillReference(still, 60, 40);
const area = subjectVisible({ rings: [[{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }]] as const });
const flat = defineSubject({ id: 'still', materials: [{ id: 'paper', localColor: '#ffffff' }], parts: [{ id: 'all', material: 'paper', visibility: area }], silhouette: area, frames: [] });

const refine = techniqueRefineDraw('refine', 'the still, coarse to fine', {
  passes: [{ radiusPx: 8, threshold: 0, reach: 4 }, { radiusPx: 3, threshold: 0.25, reach: 3 }],
  brush: { kit: 'gouache', brush: 'round' }, breadth: 1.2, opacity: 1,
}, () => reference);

function painted(paper: `#${string}`) {
  const technique = defineTechnique({ name: 'still', palettes: ['local'], sampling: { fps: 12 },
    steps: [refine, { name: 'actor', kind: 'place', sheet: ['refine'], paper: { color: paper, absorbency: 0.3 }, medium: 'gouache', card: 'none' }], show: ['actor'] }, {});
  const [{ document }] = techniqueSheets(technique, flat, { widthPx: 60, heightPx: 40 });
  return document.layers.flatMap((group) => group.children ?? []);
}

test('a fine pass leaves a solved match alone and corrects an uncovered patch', async () => {
  const matching = await withPaintingCanvases(run => run(() => painted('#203040')), async () => stampRasterBlur(reference, 3));
  const missed = await withPaintingCanvases(run => run(() => painted('#203040')), async () => stampRasterOf(reference.grid));
  assert.ok(matching.every(layer => !layer.key.startsWith('refine.p-1')));
  assert.ok(missed.some(layer => layer.key.startsWith('refine.p-1')));
});

test('a broad stroke ends at a hard edge in the reference, though the canvas there is still bare and its field runs across', () => {
  // A dark canvas differs from both halves, so only the reference's edge can stop a stroke pulled straight across it.
  const bare = stampRasterOf(reference.grid, [0, 0, 0]);
  const strokes = techniqueRefineStrokes(reference, bare, { radiusPx: 8, threshold: 0, reach: 10 }, 'edge', 'initial/0', { field: () => 0 });
  assert.ok(strokes.some((stroke) => stroke.points.length > 2));
  for (const { points } of strokes) assert.ok(points.every(({ x }) => x < 30 === points[0].x < 30), points.map(({ x }) => x.toFixed(0)).join(' '));
  // A stroke starting at the edge that it stops at once would lay a dot: none does. (The raster's border ends others.)
  const atEdge = strokes.filter(({ points }) => Math.abs(points[0].x - 30) < 8);
  assert.ok(atEdge.every(({ points }) => points.length > 2), atEdge.map(({ points }) => points.length).join(' '));
});
