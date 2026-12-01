import assert from 'node:assert/strict';
import { test } from 'node:test';
import { traceSubjectMaskRings } from './subject-three-raster.ts';

const layout = { x0: 0, y0: 0, cell: 1, columns: 40, rows: 30 };
const edge = (x: number) => 10 + x / 8;
const position = (k: number) => ({ x: k % layout.columns, y: Math.floor(k / layout.columns) });

test('a traced shallow slope comes out straight, without the stairs of the samples it was read from', () => {
  const [ring] = traceSubjectMaskRings(layout, (k) => position(k).y >= edge(position(k).x));
  // Where the trace crosses x along the slope, read off its segments.
  const traced = (x: number) => ring.flatMap((a, k) => {
    const b = ring[(k + 1) % ring.length];
    const y = a.y + ((x - a.x) * (b.y - a.y)) / (b.x - a.x);
    return (a.x - x) * (b.x - x) <= 0 && a.x !== b.x && Math.abs(y - edge(x)) < 2 ? [y] : [];
  });
  // A sample's stair is a cell high; what's left of it is a fraction of that.
  for (let x = 6; x <= 33; x += 0.5) assert.ok(traced(x).length === 1 && Math.abs(traced(x)[0] - edge(x)) < 0.25, `at ${x}: ${traced(x).join(', ')}`);
});

test('a small round traced keeps its size, where easing a slope straight would shrink it', () => {
  const [ring] = traceSubjectMaskRings(layout, (k) => Math.hypot(position(k).x - 15, position(k).y - 15) <= 4);
  const mean = ring.reduce((sum, p) => sum + Math.hypot(p.x - 15, p.y - 15), 0) / ring.length;
  // 49 samples lie within 4 of the centre: a round of their area has a radius of 3.95.
  assert.ok(Math.abs(mean - Math.sqrt(49 / Math.PI)) < 0.15, `${mean}`);
});

test('a strip one sample wide keeps its painted area when its two edges fit the same line', () => {
  const [ring] = traceSubjectMaskRings(layout, (k) => {
    const { x, y } = position(k);
    return y === 9 && x >= 2 && x <= 4;
  });
  assert.ok(ring?.length >= 3);
  assert.ok(Math.min(...ring.map(p => p.y)) < 9 && Math.max(...ring.map(p => p.y)) > 9);
});
