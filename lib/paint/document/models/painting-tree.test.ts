import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Layer, PaintingDocument, Sheet } from './painting-document.ts';
import type { Paper } from '#lib/paint/paint-kit/models/paint-kit.ts';
import { STAMP_CARD_FLAT, STAMP_CARD_LOOK } from '#lib/paint/painting/models/stamp-card-relief.ts';
import { paintingTree } from './painting-tree.ts';

const ROOT_PAPER: Paper = { color: '#f4f2ed', absorbency: 0.5 };
const HERON_PAPER: Paper = { color: '#efe9dc', absorbency: 0.4 };

const layer = (key: string, sheet?: Sheet): Layer => ({ key, ...(sheet && { sheet }), washes: [] });

test("a document's sheets: the root's over the document, an own sheet edged by its paint, drying by its owner's medium at its own scale, `scene` back on the root's", () => {
  const pond: PaintingDocument = {
    widthPx: 320, heightPx: 240, paper: ROOT_PAPER, medium: 'watercolour', dryingScale: 0.025, layers: [
      layer('sky'),
      { key: 'heron', medium: 'gouache', sheet: { kind: 'own', paper: HERON_PAPER }, children: [layer('body'), layer('neck'), layer('shadow', { kind: 'scene' })] },
    ],
  };
  const tree = paintingTree(pond);
  assert.deepEqual(tree.sheets, [
    { owner: null, paper: ROOT_PAPER, edge: 'document', card: STAMP_CARD_FLAT, water: 'watercolour', dryingScale: 0.025 },
    { owner: 'heron', paper: HERON_PAPER, edge: 'union', card: STAMP_CARD_LOOK, water: 'gouache', dryingScale: 1 },
  ]);
  assert.deepEqual(tree.layers.map(({ node, sheet, groups, medium }) => [node.key, sheet.owner, groups, medium]), [
    ['sky', null, [], 'watercolour'], ['body', 'heron', ['heron'], 'gouache'], ['neck', 'heron', ['heron'], 'gouache'], ['shadow', null, ['heron'], 'gouache'],
  ]);
});
