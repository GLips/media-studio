import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveReviewMark, reviewMarkIndexAt } from './review-marks.ts';
import type { ReviewMark } from './review-threads.ts';

const size = { w: 1000, h: 500 };
const arrow: ReviewMark = { kind: 'arrow', from: { x: 0.1, y: 0.1 }, to: { x: 0.3, y: 0.1 } };
const ring: ReviewMark = { kind: 'ellipse', c: { x: 0.5, y: 0.5 }, rx: 0.1, ry: 0.2 };

test('a click picks the stroke drawn near it: an arrow along its shaft, a circle on its outline, never its inside', () => {
  const marks = [arrow, ring];
  assert.equal(reviewMarkIndexAt(marks, { x: 0.2, y: 0.11 }, size, 8), 0);
  assert.equal(reviewMarkIndexAt(marks, { x: 0.6, y: 0.5 }, size, 8), 1);
  assert.equal(reviewMarkIndexAt(marks, { x: 0.5, y: 0.5 }, size, 8), -1);
});

test('the later of two overlapping strokes is picked, as it lies on top', () => {
  assert.equal(reviewMarkIndexAt([arrow, arrow], { x: 0.2, y: 0.1 }, size, 8), 1);
});

test('a moved stroke keeps its shape and stays on the frame', () => {
  assert.deepEqual(moveReviewMark(arrow, 0.1, 0.05), { kind: 'arrow', from: { x: 0.2, y: 0.15 }, to: { x: 0.4, y: 0.15 } });
  assert.deepEqual(moveReviewMark(ring, 0.9, 0), { ...ring, c: { x: 1, y: 0.5 } });
});
