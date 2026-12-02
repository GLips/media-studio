import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DirectApplication, StrokeGeometry } from '#lib/paint/document/models/painting-document.ts';
import { compilePaintingSelection } from '#lib/paint/document/models/painting-document-compile.ts';
import { painting } from '#lib/paint/document/models/painting-source.ts';
import { paintingTestBrushOf } from '#lib/paint/document/models/painting-test-brush.ts';
import { stampRingsDistance } from '#lib/paint/painting/models/stamp-region.ts';
import type { SubjectSurfaceAddress, SurfaceEvidence } from '#lib/paint/subject/models/subject-evidence.ts';
import { bindSubjectSurfaceStroke, projectSubjectSurfaceStroke, subjectFlatPaintClip } from './subject-surface-strokes.ts';

const width = 80, height = 32;
function card(cover: 'clear' | 'strip' | 'fold' | 'crossing'): SurfaceEvidence {
  return { convention: 'view-x-right-y-down-z-toward-viewer', layout: { x0: 0, y0: 0, cell: 1, columns: width, rows: height },
    coverage: new Float32Array(width * height).fill(1), part: new Int16Array(width * height), normals: new Float32Array(3 * width * height),
    depth: new Float32Array(width * height).fill(10), restPosition: new Float32Array(3 * width * height), projector: {
      addressAt({ x, y }): SubjectSurfaceAddress {
        const front = cover !== 'clear' && Math.abs(x - 40) <= 1;
        const plate = x < 25 || (front && cover === 'crossing') ? 'left' : 'right';
        return { subject: 'card', part: 'card', piece: front && cover === 'strip' ? 'strip' : plate,
          side: 1, rest: [x, y, front ? 1 : 0], extent: width, coordinates: [] };
      },
      project: ({ rest: [x, y, z], side }) => ({ x, y, facing: side, depth: 10 - z }),
    } };
}
const line: DirectApplication & StrokeGeometry = { kind: 'stroke', brush: { style: 'ink', brush: 'round' }, diameterPx: 7, seed: 'held',
  charge: { kind: 'paint', mix: { parts: [{ pigment: '#446688', amount: 1 }], strength: 1 } }, subpaths: [[{ x: 5, y: 16 }, { x: 74, y: 16 }]] };
const placed = (app: typeof line) => compilePaintingSelection(painting({ default: () => ({ widthPx: width, heightPx: height, medium: 'gouache', paper: { color: '#ffffff', absorbency: 0.5 },
  layers: [{ key: 'ink', washes: [{ key: 'dry', wetHistory: false, applications: [app] }] }] }) }), paintingTestBrushOf).sheets[0].program.entries[0].deposit.stamps.rows;

test('seams preserve a loaded stroke, a thin occluder clips its middle, and a same-sheet fold requests fresh paint', () => {
  const clear = card('clear'), strip = card('strip'), record = bindSubjectSurfaceStroke(line, clear, { x: 15, y: 16 });
  assert.ok(record);
  assert.equal(record.owners.length, 2);
  for (const surface of [clear, strip, card('clear')]) {
    const result = projectSubjectSurfaceStroke(record, surface);
    assert.ok(result.kind === 'visible');
    assert.equal(result.application.subpaths.length, 1);
    assert.deepEqual(placed(result.application), placed(line));
    assert.equal(result.application.charge, line.charge);
    const clip = result.application.clips?.[0];
    assert.ok(clip?.region.kind === 'polygon');
    const { rings } = clip.region;
    assert.ok(stampRingsDistance(rings, 20, height + 0.5) > 0, 'empty paper leaves the outer feather to the look');
    assert.deepEqual([10, 40, 70].map(x => stampRingsDistance(rings, x, 16) > 0), [true, surface !== strip, true]);
    const next = projectSubjectSurfaceStroke({ ...record }, surface);
    assert.ok(next.kind === 'visible' && next.application.clips?.[0] === clip);
  }
  const bare = subjectFlatPaintClip(card('clear'));
  assert.ok(bare?.region.kind === 'polygon');
  assert.ok(stampRingsDistance(bare.region.rings, 30, 16) < 0);
  const mixed = card('clear');
  for (let k = 0; k < mixed.part.length; k++) if (k % width < 30) mixed.part[k] = -1;
  const flat = subjectFlatPaintClip(mixed);
  assert.ok(flat?.region.kind === 'polygon');
  const flatRings = flat.region.rings;
  assert.deepEqual([15, 31, width + 1].map(x => stampRingsDistance(flatRings, x, 16) > 0), [true, false, true]);
  const keep = { region: { kind: 'polygon' as const, rings: [[{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 25, y: 32 }]] } };
  const clipped = bindSubjectSurfaceStroke({ ...line, clips: [keep] }, clear, { x: 15, y: 16 });
  assert.ok(clipped);
  const extra = { ...keep }, replay = projectSubjectSurfaceStroke(clipped, strip, [keep, extra]);
  assert.ok(replay.kind === 'visible');
  assert.deepEqual(replay.application.clips?.slice(1), [keep, extra]);
  assert.equal(projectSubjectSurfaceStroke(record, card('fold')).kind, 'fold');
  assert.equal(projectSubjectSurfaceStroke(record, card('crossing')).kind, 'crossing');
  const shifted = card('clear'), neutral = clear.projector!;
  const translated = { ...shifted, projector: {
    addressAt: ({ x, y }: { x: number; y: number }) => neutral.addressAt({ x: x - 2, y }),
    project: (address: SubjectSurfaceAddress) => { const p = neutral.project(address)!; return { ...p, x: p.x + 2 }; },
  } };
  assert.equal(projectSubjectSurfaceStroke(record, translated, [], (birth, now) => birth.x + 2 === now.x).kind, 'visible');
  assert.equal(projectSubjectSurfaceStroke(record, clear, [], (birth, now) => birth.x === now.x && birth.y === now.y).kind, 'visible');
  assert.equal(projectSubjectSurfaceStroke(record, clear, [], (_, p) => p.x < 40).kind, 'appearance', 'a changed decal on the same geometry');
  assert.equal(projectSubjectSurfaceStroke(record, clear, [], () => false).kind, 'appearance', 'a change across the entire footprint');
  assert.equal(projectSubjectSurfaceStroke(record, clear, [], (_, p) => Math.abs(p.x - 33) > 1).kind, 'visible', 'a displaced rim');
  assert.equal(projectSubjectSurfaceStroke(record, strip, [], (_, p) => Math.abs(p.x - 40) > 1).kind, 'visible');
});

test('an authored end dab touching its part only at nib width follows that part and keeps its offset', () => {
  function at(offset: number): SurfaceEvidence {
    const evidence = card('clear');
    return { ...evidence, projector: {
      addressAt({ x, y }) {
        const part = x >= 20 + offset ? 'slate' : 'rivet';
        return { subject: 'card', part, piece: part, side: 1, extent: width, rest: [x - offset, y, 0], coordinates: [] };
      },
      project: ({ rest: [x, y] }) => ({ x: x + offset, y, depth: 10, facing: 1 }),
    } };
  }
  const end = { x: 18, y: 10 }, app = { ...line, subpaths: [[{ ...end, y: 11 }, end]] };
  const dab = bindSubjectSurfaceStroke(app, at(0), { ...end, part: 'slate' });
  assert.ok(dab && dab.centre.part === 'slate' && dab.contacts.every(contact => contact.part === 'slate'));
  const result = projectSubjectSurfaceStroke(dab, at(8));
  assert.ok(result.kind === 'visible');
  assert.deepEqual(result.application.subpaths, [[{ x: 26, y: 11 }, { x: 26, y: 10 }]]);
  assert.equal(bindSubjectSurfaceStroke(app, at(8), { ...end, part: 'slate' }), undefined);
});
