import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LayerNode } from '#lib/paint/document/models/painting-document.ts';
import type { SurfaceEvidence } from '#lib/paint/subject/models/subject-evidence.ts';
import { subjectVisible } from '#lib/paint/subject/models/subject-geometry.ts';
import { defineSubject } from '#lib/paint/subject/models/subject.ts';
import { techniqueSheets } from './technique-planes.ts';
import { deriveTechnique } from './paint-technique.ts';
import { createGouacheTechnique, createWatercolorTechnique } from './painter-techniques.ts';

const brush = { kit: 'test', brush: 'any' };
const watercolorTechnique = createWatercolorTechnique({
  brushes: { wash: brush, wet: brush, mark: brush, texture: brush, detail: brush, line: brush }, pigments: { cool: '#3050a0', warm: '#6a4a30', sky: '#5090c0' },
});
const gouacheTechnique = createGouacheTechnique({ brushes: { block: brush, detail: brush }, paperColor: '#f6efde' });

/** A flat face toward the viewer over 160 px square, under a low key: lit too little for soft light, enough for a cel's. */
function flatSurface(): SurfaceEvidence {
  const cell = 4, columns = 41, rows = 41, size = columns * rows, normals = new Float32Array(3 * size);
  for (let at = 0; at < size; at++) normals[3 * at + 2] = 1;
  return { convention: 'view-x-right-y-down-z-toward-viewer', layout: { x0: 0, y0: 0, cell, columns, rows }, coverage: new Float32Array(size).fill(1), normals, depth: new Float32Array(size).fill(100), part: new Int16Array(size), restPosition: new Float32Array(3 * size) };
}
const square = subjectVisible({ rings: [[{ x: 20, y: 20 }, { x: 140, y: 20 }, { x: 140, y: 140 }, { x: 20, y: 140 }]] } as const);
const flat = { id: 'block', materials: [{ id: 'clay', localColor: '#b0643c' }], parts: [{ id: 'body', material: 'clay', visibility: square }], silhouette: square } as const;
const block = defineSubject(Object.assign({}, flat, {
  surface: flatSurface(),
  illumination: { convention: 'view-x-right-y-down-z-toward-viewer', key: { direction: { x: -0.7, y: -0.7, z: 0.14 }, intensity: 1 }, fills: [] },
} as const));
const size = { widthPx: 160, heightPx: 160 };
const keysUnder = (node: LayerNode): string[] => [node.key, ...(node.children ?? []).flatMap(keysUnder)];

/** Each technique, and it derived to a shade deeper than its painter allows: with() names fields but checks no ranges. */
const cases = [
  [watercolorTechnique, deriveTechnique(watercolorTechnique, { replace: { paint: (paint) => paint.with({ shadowDepth: 5 }) } })],
  [gouacheTechnique, deriveTechnique(gouacheTechnique, { replace: { paint: (paint) => paint.with({ shadowDepth: 5 }) } })],
] as const;

for (const [technique, deep] of cases) {
  test(`${technique.name}: its cast shadow lies on a sheet of its own on no card, shown before the actor's figure card`, () => {
    const [ground, actor] = techniqueSheets(technique, block, size);
    assert.deepEqual([ground.name, actor.name], ['ground', 'actor']);
    assert.deepEqual(keysUnder(ground.document.layers[0]), ['ground', 'block.ground']);
    assert.equal(ground.document.layers[0].sheet, undefined);
    assert.equal(actor.document.layers[0].sheet?.kind, 'own');
    assert.ok(!keysUnder(actor.document.layers[0]).includes('block.ground'));
  });

  test(`${technique.name}: its paint reads the subject's surface and light, and refuses an option out of range when it draws`, () => {
    const unlit = defineSubject(flat);
    assert.throws(() => techniqueSheets(technique, unlit, size), /paint reads (surface|illumination) evidence/);
    assert.throws(() => techniqueSheets(deep, block, size), /shadowDepth is 5, outside 0\.\.2/);
    assert.notDeepEqual(techniqueSheets(technique.with({ light: 'soft' }), block, size)[1].document, techniqueSheets(technique, block, size)[1].document);
  });
}
