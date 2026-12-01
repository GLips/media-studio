import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LayerNode } from '#lib/paint/document/models/painting-document.ts';
import { SUBJECT_HIDDEN, subjectVisible } from '#lib/paint/subject/models/subject-geometry.ts';
import { defineSubject } from '#lib/paint/subject/models/subject.ts';
import { subjectFigureSheet } from './subject-figure-card.ts';

const ring = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 100 }, { x: 0, y: 100 }];
const post = defineSubject({
  id: 'post', materials: [{ id: 'wood', localColor: '#8a5a30' }],
  parts: [{ id: 'pole', material: 'wood', visibility: subjectVisible({ rings: [ring] }) }], silhouette: subjectVisible({ rings: [ring] }),
});
const paper = { color: '#f4f2ed', absorbency: 0.5 } as const;
const form: LayerNode = { key: 'post.form', washes: [] };

test("a figure sheet's card follows the silhouette, fading a share of its height; a hidden subject's is a bare group", () => {
  assert.deepEqual(subjectFigureSheet(post, [form], { key: 'post-card', paper }), {
    key: 'post-card', sheet: { kind: 'own', paper, card: { figure: { kind: 'polygon', rings: [ring] }, fadePx: 1.5 } }, children: [form],
  });
  assert.deepEqual(subjectFigureSheet({ ...post, silhouette: SUBJECT_HIDDEN }, [form], { key: 'post-card', paper }), { key: 'post-card', children: [form] });
});
