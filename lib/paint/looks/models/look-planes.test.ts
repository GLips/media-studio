import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LayerNode, PaintingDocument } from '#lib/paint/document/models/painting-document.ts';
import { withPaintingCanvases } from '#lib/paint/document/models/painting-canvas.ts';
import { stampRasterOf } from '#lib/paint/painting/models/stamp-raster.ts';
import { lookCanvasSoFar } from './look-refine.ts';
import { sourceDrawings } from '#lib/paint/shot/models/shot-props.ts';
import { trail } from '#lib/paint/shot/models/shot-trail.ts';
import { subjectFrameMarks } from '#lib/paint/subject-painting/models/subject-frame-marks.ts';
import { subjectPaintKey } from '#lib/paint/subject-painting/models/subject-painter.ts';
import { subjectVisible } from '#lib/paint/subject/models/subject-geometry.ts';
import { defineSubject, findSubjectFrame } from '#lib/paint/subject/models/subject.ts';
import { drawingSchedule } from '#lib/timing/drawings/models/drawing-schedule.ts';
import { lookPlanes, lookSheets, type LookPosedSubject } from './look-planes.ts';
import { lookDraw, type LookStep } from './look-step.ts';
import { defineLook } from './paint-look.ts';

const brush = { style: 'watercolor', brush: 'ink' };
const size = { widthPx: 200, heightPx: 200 };

/** A square card slid `dx` px along, its front frame with it. */
function card(dx: number) {
  const ring = [{ x: 20 + dx, y: 20 }, { x: 100 + dx, y: 20 }, { x: 100 + dx, y: 100 }, { x: 20 + dx, y: 100 }];
  const area = subjectVisible({ rings: [ring] as const });
  const basis = { origin: { x: 60 + dx, y: 60 }, xAxis: { x: 40, y: 0 }, yAxis: { x: 0, y: 40 } };
  return defineSubject({
    id: 'card', materials: [{ id: 'paper', localColor: '#ffffff' }], parts: [{ id: 'face', material: 'paper', visibility: area }],
    silhouette: area, frames: [{ id: 'front', owner: 'face', from: { kind: 'projected', status: { kind: 'available', basis } } }],
  });
}

/** One hatch anchored to the card's front, dealt by the draw's token. */
const hatch = lookDraw('hatch', 'one anchored hatch', {}, (subject, _params, token): LayerNode[] => {
  const key = subjectPaintKey(subject.id, [subject.parts.get(findSubjectFrame(subject, 'front')!.owner)!.ref, 'hatch']);
  const charge = { kind: 'paint', mix: { parts: [{ pigment: '#202020', amount: 1 }], strength: 1 } } as const;
  const applications = subjectFrameMarks(subject, 'front', { address: ['hatch'], token, brush, diameterPx: 4, charge }, random => [{ x: -0.8, y: random() - 0.5 }, { x: 0.8, y: 0.5 - random() }]);
  return [{ key: `${key}.layer`, washes: [{ key: `${key}.ink`, wetHistory: false, applications }] }];
});
const paper = { color: '#ffffff', absorbency: 0.5 } as const;
const look = defineLook({
  name: 'hatched', palettes: ['ink'], sampling: { fps: 12 },
  steps: [hatch, { name: 'actor', kind: 'place', sheet: ['hatch'], paper, medium: 'watercolour', card: 'none' }], show: ['actor'],
}, {});

function strokeAt(plane: ReturnType<typeof lookPlanes>[number], t: number) {
  const figure = plane.source;
  assert.ok(typeof figure === 'object' && 'kind' in figure && figure.kind === 'figure' && typeof figure.source === 'function');
  const document: PaintingDocument = figure.source({ frame: t, at: t }).painting.document;
  const application = document.layers[0].children?.[0].washes?.[0].applications[0];
  assert.ok(application?.kind === 'stroke');
  return application;
}

test('a posed subject moves its anchored marks each drawing while they keep their identity, in any seek order', () => {
  const poses = drawingSchedule({ fps: 4 });
  const subject: LookPosedSubject = { poses, at: ({ time }) => card(40 * time) };
  const [plane] = lookPlanes(look, subject, size, id => ({ id, depth: 1 }));
  assert.ok(typeof plane.source === 'object' && 'kind' in plane.source);
  assert.equal(sourceDrawings(plane.source), poses);
  const at = (t: number) => strokeAt(plane, t);
  const first = at(0), turned = at(0.5);
  assert.equal(first.seed, turned.seed);
  assert.equal(turned.subpaths[0][0].x - first.subpaths[0][0].x, 20);
  assert.deepEqual(at(0.6), turned);
  // A frame painted alone matches the same frame after others.
  const [alone] = lookPlanes(look, subject, size, id => ({ id, depth: 1 }));
  assert.deepEqual(strokeAt(alone, 0.5), turned);
});

test('an image placement shows a process step as an effect reading its sheets', () => {
  const steps: LookStep[] = [...look.steps,
    { name: 'echo', kind: 'process', definition: trail.definition, params: {}, inputs: { source: 'actor' }, space: 'local' },
    { name: 'echoed', kind: 'place', image: 'echo' }];
  const placed = (space: 'local' | 'stage', show: string[]) => lookPlanes({ steps: steps.map(step => (step.name === 'echo' ? { ...step, space } : step)), show },
    card(0), size, id => ({ id: `plane-${id}`, depth: 1 }));
  const [echoed] = placed('local', ['echoed']);
  assert.equal(echoed.id, 'plane-echoed');
  assert.ok(typeof echoed.source === 'object' && 'kind' in echoed.source && echoed.source.kind === 'effect');
  assert.equal(echoed.source.definition, trail.definition);
  assert.equal((echoed.source.inputs.source as { kind: string }).kind, 'figure');
  const [, staged] = placed('stage', ['actor', 'echoed']);
  assert.ok(typeof staged.source === 'object' && 'kind' in staged.source && staged.source.kind === 'effect');
  assert.deepEqual(staged.source.inputs.source, { kind: 'plane-image', plane: 'plane-actor' });
  assert.throws(() => placed('stage', ['echoed']), /reads 'actor' in stage space, which needs it shown/);
  assert.throws(() => lookSheets({ steps, show: ['echoed'] }, card(0), size), /'echoed' places an image/);
});

test('a draw reads the layers the draws ahead of it on its sheet laid, to refine them', () => {
  const read: string[][] = [];
  const refine = lookDraw('refine', 'a pass reading what is laid', {}, (_subject, _params, _token, before): LayerNode[] => {
    read.push(before.layers.map(({ key }) => key));
    return [];
  });
  const [{ document }] = lookSheets({ steps: [hatch, refine,
    { name: 'actor', kind: 'place', sheet: ['hatch', 'refine'], paper, medium: 'watercolour', card: 'none' },
    { name: 'bare', kind: 'place', sheet: ['refine'], paper, medium: 'watercolour', card: 'none' },
  ], show: ['actor', 'bare'] }, card(0), size);
  // On a second sheet the same draw reads that sheet's own canvas, not the first's.
  assert.deepEqual(read, [['card.part:face.hatch.layer'], []]);
  assert.equal(document.layers.length, 1);
});

test('a completed figure on one plane cannot supply the other plane’s first canvas read', async () => {
  const grid = { columns: 1, rows: 1, x0: 0, y0: 0, cell: 1 };
  const grounds = ['first', 'second'].map(key => lookDraw(key, 'lay the ground', {}, () => [{ key, washes: [] }]));
  const refine = lookDraw('refine', 'read the ground', {}, (_subject, _settings, _token, before) => {
    const pixel = lookCanvasSoFar(before, grid);
    return [{ key: pixel.rgb[0] ? 'red' : 'blue', washes: [] }];
  });
  const steps: LookStep[] = [...grounds, refine,
    ...['first', 'second'].map(key => ({ kind: 'place' as const, name: key + '-figure', sheet: [key, 'refine'], paper, medium: 'gouache' as const, card: 'none' as const }))];
  const planes = lookPlanes({ steps, show: ['first-figure', 'second-figure'] }, card(0), size, id => ({ id, depth: 1 }));
  const result = await withPaintingCanvases(run => run(() => planes.map(({ source }) => {
    assert.ok(typeof source === 'object' && 'kind' in source && source.kind === 'figure' && typeof source.source === 'function');
    return source.source({ frame: 0, at: 0 }).painting.document.layers[0].children?.at(-1)?.key;
  })), async ({ document }) => stampRasterOf(grid, document.layers[0].key === 'first' ? [1, 0, 0] : [0, 0, 1]));
  assert.deepEqual(result, ['red', 'blue']);
});
