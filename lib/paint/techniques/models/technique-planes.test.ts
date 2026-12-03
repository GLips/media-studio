import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LayerNode, PaintingDocument } from '#lib/paint/document/models/painting-document.ts';
import { withPaintingCanvases } from '#lib/paint/document/models/painting-canvas.ts';
import { stampRasterOf } from '#lib/paint/painting/models/stamp-raster.ts';
import { techniqueSurfaceBanks, techniqueSurfaceBirths } from './technique-surface-strokes.ts';
import { techniqueCanvasSoFar } from './technique-refine.ts';
import { sourceDrawings } from '#lib/paint/shot/models/shot-props.ts';
import { shotPlaneImage } from '#lib/paint/shot/models/shot-effect.ts';
import { trail } from '#lib/paint/shot/models/shot-trail.ts';
import { subjectPaintKey } from '#lib/paint/subject-painting/models/subject-painter.ts';
import { subjectVisible } from '#lib/paint/subject/models/subject-geometry.ts';
import { defineSubject, findSubjectPart } from '#lib/paint/subject/models/subject.ts';
import { drawingSchedule, redrawSeed } from '#lib/timing/drawings/models/drawing-schedule.ts';
import { techniquePlanes, techniqueSheets, type TechniquePosedSubject } from './technique-planes.ts';
import { techniqueDraw, type TechniqueDrawingAccess, type TechniqueStep } from './technique-step.ts';
import { defineTechnique } from './paint-technique.ts';

const brush = { kit: 'watercolor', brush: 'ink' };
const size = { widthPx: 200, heightPx: 200 };

/** A square card slid `dx` px along. */
function card(dx: number) {
  const ring = [{ x: 20 + dx, y: 20 }, { x: 100 + dx, y: 20 }, { x: 100 + dx, y: 100 }, { x: 20 + dx, y: 100 }];
  const area = subjectVisible({ rings: [ring] as const });
  return defineSubject({
    id: 'card', materials: [{ id: 'paper', localColor: '#ffffff' }], parts: [{ id: 'face', material: 'paper', visibility: area }],
    silhouette: area,
  });
}

const hatch = techniqueDraw('hatch', 'a stroke across the card', {}, (subject, _params, token): LayerNode[] => {
  const face = findSubjectPart(subject, 'face');
  assert.ok(face?.visibility.kind === 'visible');
  const key = subjectPaintKey(subject.id, [face.ref, 'hatch']);
  const [start, end] = face.visibility.geometry.rings[0];
  const charge = { kind: 'paint', mix: { parts: [{ pigment: '#202020', amount: 1 }], strength: 1 } } as const;
  const applications = [{ key, seed: redrawSeed(key, token), kind: 'stroke' as const, subpaths: [[start, end]], brush, diameterPx: 4, charge }];
  return [{ key: `${key}.layer`, washes: [{ key: `${key}.ink`, wetHistory: false, applications }] }];
});
const paper = { color: '#ffffff', absorbency: 0.5 } as const;
const technique = defineTechnique({
  name: 'hatched', palettes: ['ink'], sampling: { fps: 12 },
  steps: [hatch, { name: 'actor', kind: 'place', sheet: ['hatch'], paper, medium: 'watercolour', card: 'none' }], show: ['actor'],
}, {});

function strokeAt(plane: ReturnType<typeof techniquePlanes>[number], t: number) {
  const figure = plane.source;
  assert.ok(typeof figure === 'object' && 'kind' in figure && figure.kind === 'figure' && typeof figure.source === 'function');
  const document: PaintingDocument = figure.source({ frame: t, at: t }).painting.document;
  const application = document.layers[0].children?.[0].washes?.[0].applications[0];
  assert.ok(application?.kind === 'stroke');
  return application;
}

test('a posed sheet follows the drawing schedule and keeps the draw’s seed in any seek order', () => {
  const poses = drawingSchedule({ fps: 4 });
  const subject: TechniquePosedSubject = { poses, at: ({ time }) => card(40 * time) };
  const [plane] = techniquePlanes(technique, subject, size, id => ({ id, depth: 1 }));
  assert.ok(typeof plane.source === 'object' && 'kind' in plane.source);
  assert.equal(sourceDrawings(plane.source), poses);
  const at = (t: number) => strokeAt(plane, t);
  const first = at(0), turned = at(0.5);
  assert.equal(first.seed, turned.seed);
  assert.equal(turned.subpaths[0][0].x - first.subpaths[0][0].x, 20);
  assert.deepEqual(at(0.6), turned);
  // A frame painted alone matches the same frame after others.
  const [alone] = techniquePlanes(technique, subject, size, id => ({ id, depth: 1 }));
  assert.deepEqual(strokeAt(alone, 0.5), turned);
});

test('an image placement shows a process step as an effect reading its sheets', () => {
  const steps: TechniqueStep[] = [...technique.steps,
    { name: 'echo', kind: 'process', definition: trail.definition, params: {}, inputs: { source: 'actor' }, space: 'local' },
    { name: 'echoed', kind: 'place', image: 'echo' }];
  const placed = (space: 'local' | 'stage', show: string[]) => techniquePlanes({ steps: steps.map(step => (step.name === 'echo' ? { ...step, space } : step)), show },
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
  assert.throws(() => techniqueSheets({ steps, show: ['echoed'] }, card(0), size), /'echoed' places an image/);
  // An image from the shot, named by role, is handed in by whoever places the technique.
  const lit = steps.map(step => (step.name === 'echo' ? Object.assign({}, step, { inputs: { source: { outside: 'light' } } }) : step));
  const [fromOutside] = techniquePlanes({ steps: lit, show: ['echoed'] }, card(0), size, id => ({ id, depth: 1 }), { light: shotPlaneImage('window') });
  assert.ok(typeof fromOutside.source === 'object' && 'kind' in fromOutside.source && fromOutside.source.kind === 'effect');
  assert.deepEqual(fromOutside.source.inputs.source, { kind: 'plane-image', plane: 'window' });
  assert.throws(() => techniquePlanes({ steps: lit, show: ['echoed'] }, card(0), size, id => ({ id, depth: 1 })), /echo.source reads the outside image 'light'/);
});

test('a draw reads the layers the draws ahead of it on its sheet laid, to refine them', () => {
  const read: string[][] = [];
  const refine = techniqueDraw('refine', 'a pass reading what is laid', {}, (_subject, _params, _token, before): LayerNode[] => {
    read.push(before.layers.map(({ key }) => key));
    return [];
  });
  const [{ document }] = techniqueSheets({ steps: [hatch, refine,
    { name: 'actor', kind: 'place', sheet: ['hatch', 'refine'], paper, medium: 'watercolour', card: 'none' },
    { name: 'bare', kind: 'place', sheet: ['refine'], paper, medium: 'watercolour', card: 'none' },
  ], show: ['actor', 'bare'] }, card(0), size);
  // On a second sheet the same draw reads that sheet's own canvas, not the first's.
  assert.deepEqual(read, [['card.part:face.hatch.layer'], []]);
  assert.equal(document.layers.length, 1);
});

test('a completed figure on one plane cannot supply the other plane’s first canvas read', async () => {
  const grid = { columns: 1, rows: 1, x0: 0, y0: 0, cell: 1 };
  const grounds = ['first', 'second'].map(key => techniqueDraw(key, 'lay the ground', {}, () => [{ key, washes: [] }]));
  const refine = techniqueDraw('refine', 'read the ground', {}, (_subject, _settings, _token, before) => {
    const pixel = techniqueCanvasSoFar(before, grid);
    return [{ key: pixel.rgb[0] ? 'red' : 'blue', washes: [] }];
  });
  const steps: TechniqueStep[] = [...grounds, refine,
    ...['first', 'second'].map(key => ({ kind: 'place' as const, name: key + '-figure', sheet: [key, 'refine'], paper, medium: 'gouache' as const, card: 'none' as const }))];
  const planes = techniquePlanes({ steps, show: ['first-figure', 'second-figure'] }, card(0), size, id => ({ id, depth: 1 }));
  const result = await withPaintingCanvases(run => run(() => planes.map(({ source }) => {
    assert.ok(typeof source === 'object' && 'kind' in source && source.kind === 'figure' && typeof source.source === 'function');
    return source.source({ frame: 0, at: 0 }).painting.document.layers[0].children?.at(-1)?.key;
  })), async ({ document }) => stampRasterOf(grid, document.layers[0].key === 'first' ? [1, 0, 0] : [0, 0, 1]));
  assert.deepEqual(result, ['red', 'blue']);
});

test('independent clipped-stroke births seek across empty caches and retry a lost canvas read', async () => {
  const poses = drawingSchedule({ fps: 1 }, [{ at: 70, cadence: { fps: 2 } }]);
  const subject = { poses, at: ({ index }: { index: number }) => card(index) };
  const grid = { x0: 0, y0: 0, cell: 1, rows: 1, columns: 1 };
  const run = async (renewal: number, order: readonly number[], interrupt = false) => {
    const banks = techniqueSurfaceBanks<string>(), counts: number[] = [], outputs: string[][] = [];
    let completed = 0, targets = 0, reads = 0;
    const underBanks = techniqueSurfaceBanks<string>();
    const prefix = techniqueDraw('under', 'hold ink from the first drawing', { redraw: poses }, (_subject, _params, token, _before, access) => {
      assert.ok(access);
      assert.equal(access.current.token, token);
      const inks = underBanks(access, [0], (_key, before, index) => {
        assert.equal(before.layers.length, 0);
        return access.indexed(index).token;
      });
      return [{ key: (inks.get(0) + '.' + token).replaceAll('/', '.'), washes: [] }];
    });
    const stroke = techniqueDraw('marks', 'read independent birth canvases', {}, (_subject, _settings, _token, _before, access) => {
      assert.ok(access);
      const selected = techniqueSurfaceBirths(access.current.index, renewal);
      const sources = banks(access, selected.indices, (_on, before, index) => {
        techniqueCanvasSoFar(before, grid);
        completed++;
        return JSON.stringify([index, before.layers[0].key]);
      });
      targets++;
      const output = ['slate', 'brass', 'rim'].map(slot => sources.get(selected.forSlot(slot)) ?? access.current.token);
      return output.map((key, i) => ({ key: `${i}-${key}`, washes: [] }));
    });
    const graph = defineTechnique({ name: 'births', palettes: ['local'], sampling: { fps: 1 }, steps: [prefix, stroke,
      { name: 'shown', kind: 'place', sheet: ['under', 'marks'], paper, medium: 'gouache', card: 'none' }], show: ['shown'] }, {});
    const draw = (t: number) => withPaintingCanvases(runDrawing => runDrawing(() => techniqueSheets(graph, subject, size, { at: t })), async () => {
      reads++;
      if (interrupt) { interrupt = false; throw new Error('dropped prefix'); }
      return stampRasterOf(grid);
    });
    if (interrupt) await assert.rejects(draw(order[0]), /dropped prefix/);
    for (const t of order) {
      const start = completed + targets;
      // oxlint-disable-next-line no-await-in-loop -- seek order and completed cache entries are the subject of the check
      const [sheet] = await draw(t);
      counts.push(completed + targets - start);
      outputs.push(sheet.document.layers[0].children!.slice(1).map(layer => layer.key));
    }
    return { counts, outputs, reads };
  };
  await Promise.all([[0, 2], [0.5, 3], [1, 1]].map(async ([dial, limit]) => {
    const [direct, shuffled, sequential] = await Promise.all([run(dial, [9], dial !== 1), run(dial, [60, 9, 71, 9]),
      run(dial, Array.from({ length: 10 }, (_, i) => i))]);
    assert.equal(direct.counts[0], limit);
    assert.deepEqual(shuffled.outputs[1], direct.outputs[0]);
    assert.deepEqual(shuffled.outputs[3], sequential.outputs[9]);
    assert.ok([...shuffled.counts, ...sequential.counts].every(n => n <= limit));
    assert.equal(direct.reads, dial === 1 ? 0 : limit);
  }));
});

test('two sheets keep their own pair of birth plans', () => {
  const poses = drawingSchedule({ fps: 12 }), before = { ...size, layers: [], medium: 'gouache' as const, paper };
  const current = poses.at(9 / 12), subject = card(0), source = {};
  const banks = techniqueSurfaceBanks<number>();
  let count = 0;
  const access = (scope: string): TechniqueDrawingAccess => ({ current, source, scope, indexed: i => poses.indexed(current.time, i),
    at: (i, use) => use(subject, before, poses.indexed(current.time, i)) });
  for (const scope of ['coat', 'ink', 'coat', 'ink']) banks(access(scope), [7, 9], () => ++count);
  assert.equal(count, 4);
});
