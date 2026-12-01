import assert from 'node:assert/strict';
import { stampMarksList, type FrozenStampMarks } from '#lib/paint/brush/models/stamp-mark-rows.ts';
import { test } from 'node:test';
import { PAINT_MEDIA } from '#lib/paint/materials/models/paint-medium.ts';
import { STAMP_BRUSH_UNMEASURED, stampLinearDynamics, type StampBrush } from '#lib/paint/brush/models/stamp-brush.ts';
import { stampMarkStamps, stampScatterMarks, type StampMark } from './stamp-marks.ts';
import { stampMaterialSet, type StampMaterialSet } from './stamp-material-set.ts';
import { compileStampPaintRecipe, stampMixedPainting, stampPassDeposits } from './stamp-paint-recipe-compile.ts';
import { stampPaintRecipe } from './stamp-paint-recipe.ts';
import type { StampPaintEnvironment, StampPassageScope } from './stamp-paint-recipe-types.ts';
import type { PaintMaterial } from '#lib/paint/materials/models/paint-material.ts';
import { stampPolygonDistance, stampRegionPolygon, type StampRegion } from './stamp-region.ts';
import { stampDrying, stampPaintMedia } from './stamp-wetness.ts';
import { compileStampWetness } from './stamp-wash-waits.ts';
import { stampRoundTipsOf, stampRoundTipStatedProfile } from './stamp-tip-support.ts';
import { WATERCOLOUR_PIGMENTS } from '#lib/paint/materials/models/paint-watercolour-pigments.ts';
import { stampCharge } from './stamp-wet-techniques.ts';

const WET: StampPaintEnvironment = { paper: { color: '#ffffff' }, mixing: { kind: 'pigment', medium: PAINT_MEDIA.watercolour, pigments: WATERCOLOUR_PIGMENTS } };

const brush: StampBrush = {
  profile: STAMP_BRUSH_UNMEASURED,
  name: 'Round',
  blend: 'normal',
  accumulation: { kind: 'glaze', build: 0 },
  tip: { image: { style: 'wash', pack: 'vvds', file: 'tips/round.png' }, roundness: 1, sampling: 'isotropic' },
  spacing: 0.1,
  stepping: 'spread',
  dynamics: stampLinearDynamics({ size: { random: 0.3 }, rotation: { random: 0.5 } }),
  scatter: { count: 2, radius: 0.2, lateral: 0.2 },
  rotation: { angle: 0, randomStart: false },
  flip: { x: false, y: false },
  blur: { amount: 0, jitter: 0 },
  taper: { start: 0.2, end: 0.2, size: 0.3, opacity: 0.5, shape: 0, pressure: 0 },
  falloff: 0,
  flow: 1,
};
brush.profile = stampRoundTipStatedProfile(brush);
const field: StampRegion = { kind: 'polygon', points: [{ x: 100, y: 100 }, { x: 700, y: 100 }, { x: 700, y: 300 }, { x: 100, y: 300 }] };
const color = (value: `#${string}`): PaintMaterial => ({ kind: 'color', color: value });
const wells = stampMaterialSet({ blue: { material: color('#2244aa'), weight: 2 }, rose: color('#cc5577'), none: { material: color('#000000'), weight: 0 } });

test('a scatter keeps its first marks where they were as it asks for more, inside its area or along its path, and its weight', () => {
  const half = { kind: 'linear' as const, from: { x: 399, y: 0, value: 0 }, to: { x: 401, y: 0, value: 1 } };
  const scatter = (count: number) => stampScatterMarks({ kind: 'area', region: field, weight: half }, { count, length: [20, 40], diameter: [10, 20], key: 'sky' });
  const few = scatter(5), more = scatter(40);
  assert.deepEqual(more.slice(0, 5), few);
  const polygon = stampRegionPolygon(field);
  for (const mark of more) {
    assert.ok(stampPolygonDistance(polygon, mark.center.x, mark.center.y) > 0);
    // The weight is 0 left of x = 399: nothing lands there.
    assert.ok(mark.center.x > 399);
    assert.ok(mark.length >= 20 && mark.length <= 40 && mark.diameter >= 10 && mark.diameter <= 20);
  }
  assert.deepEqual(more.map((mark) => mark.key).slice(0, 2), ['sky-0', 'sky-1']);
  // Along a path, each runs the way the path does there, within its spread.
  const along = stampScatterMarks({ kind: 'along', path: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], spread: 5 }, { count: 30, length: [5, 5], diameter: [4, 4], key: 'edge' });
  for (const { center, angle } of along) {
    const across = angle === 0 ? Math.abs(center.y) : Math.abs(center.x - 100);
    assert.ok([0, Math.PI / 2].includes(angle) && across <= 5);
  }
  // Weighted along it, none land where the weight is 0: past x = 50 on the first leg, nor on the second.
  const early = { kind: 'linear' as const, from: { x: 49, y: 0, value: 1 }, to: { x: 51, y: 0, value: 0 } };
  const weighted = stampScatterMarks({ kind: 'along', path: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], spread: 5, weight: early }, { count: 30, length: [5, 5], diameter: [4, 4], key: 'edge' });
  for (const { center, angle } of weighted) assert.ok(center.x < 51 && angle === 0, `a mark at ${center.x}, ${center.y}`);
});

/** Where each stamp lands and turns. */
const where = (stamps: FrozenStampMarks) => stampMarksList(stamps).map(({ x, y, rotation }) => [x, y, rotation]);

test('a deposit built from a mark is placed from the mark, whatever its ID, and a key names one mark', () => {
  const mark: StampMark = { key: 'leaf', brush, diameter: 30, geometry: { kind: 'stroke', path: [{ x: 50, y: 50 }, { x: 200, y: 80 }], hand: { profile: 'swell', wobble: { pressure: 0.1, position: 0.2 } } } };
  const painting = compileStampPaintRecipe(stampPaintRecipe(WET, (paint) => paint.group('g', { composite: 'glaze', opacity: 1 }, (group) => {
    group.passage('dry', { wetHistory: false }, (pass) => pass.mark('a', { mark, well: { paint: color('#336633') } }));
    group.passage('wet', {}, (wash) => wash.mark('b', { mark, well: { paint: color('#663333'), water: 0.6 } }));
  })));
  const [a, b] = painting.groups[0].passes.flatMap(stampPassDeposits);
  const placed = stampMarkStamps(mark, mark.key);
  // Placed alone, a mark has no medium to unload in: where its stamps land agrees, not how much paint they carry.
  for (const deposit of [a, b]) {
    assert.deepEqual(where(deposit.stamps), where(placed.stamps));
    assert.deepEqual(deposit.grainOffset, placed.grainOffset);
  }
  assert.equal(b.action.kind === 'paint' && b.action.water, 0.6);
  const twice = () => compileStampPaintRecipe(stampPaintRecipe(WET, (paint) => paint.group('g', { composite: 'opaque' }, (group) => group.passage('p', { wetHistory: false }, (pass) => {
    pass.mark('a', { mark, well: { paint: color('#336633') } });
    pass.mark('b', { mark: { ...mark }, well: { paint: color('#336633') } });
  }))));
  assert.throws(twice, /two marks share the key leaf/);
});

/** A charge into a wash over the sky, its painting compiled. */
const charged = (charge: (wash: StampPassageScope) => void) => compileStampPaintRecipe(stampPaintRecipe(WET, (paint) => paint.group('g', { composite: 'glaze', opacity: 1 }, (group) => group.passage('w', {}, (wash) => {
  wash.fill('sky', { brush, size: 40, application: { kind: 'flood' }, region: field, well: { paint: color('#88aacc') } });
  charge(wash);
}))));

test('a charge lays its touches as strokes in order, each loaded from its set by its own key, a new well moving none of them', () => {
  const settings = { placement: { kind: 'area', region: field } as const, touches: 12, brush, size: [20, 30] as const, length: [30, 60] as const };
  const touches = (mixtures: StampMaterialSet) => stampPassDeposits(charged((wash) => stampCharge(wash, 'warm', { ...settings, well: { paint: mixtures } })).groups[0].passes[0]).slice(1);
  const laid = touches(wells);
  assert.deepEqual(laid.map(({ id }) => id), Array.from({ length: 12 }, (_, k) => `g/w/warm-${k}`));
  const colours = new Set(laid.map(({ action }) => (action.kind === 'paint' && action.material.kind === 'constant' && action.material.value.kind === 'color' ? action.material.value.color : null)));
  assert.ok(colours.has('#2244aa') && colours.has('#cc5577') && !colours.has('#000000'));
  const rewelled = touches({ kind: 'set', entries: [...wells.entries, { id: 'ochre', material: color('#cc9944'), weight: 1 }] });
  assert.deepEqual(rewelled.map(({ stamps }) => stamps), laid.map(({ stamps }) => stamps));
  assert.throws(() => touches({ kind: 'set', entries: [{ id: 'a', material: color('#000000'), weight: 0 }] }), /every entry weighs 0/);
  assert.throws(() => stampMaterialSet({ a: { material: color('#000000'), weight: 0 } }), /every entry weighs 0/);
});

test("a charge when damp waits for the paper under its touches, not for wetter paint elsewhere in the wash", () => {
  const painting = charged((wash) => {
    wash.stamps('puddle', { brush, size: 60, at: [{ x: 600, y: 200 }], well: { paint: color('#223366'), water: 1 } });
    stampCharge(wash, 'cool', { placement: { kind: 'along', path: [{ x: 150, y: 200 }, { x: 300, y: 200 }], spread: 10 }, touches: 4, well: { paint: wells }, brush, size: [16, 16], length: [20, 30], when: 'damp' });
  });
  const [pass] = painting.groups[0].passes;
  const { wetting } = PAINT_MEDIA.watercolour, paper = { color: '#ffffff' } as const;
  const { waits: [local] } = compileStampWetness(painting, stampPaintMedia(stampMixedPainting(painting), () => PAINT_MEDIA.watercolour), stampRoundTipsOf()).washes.get(pass)!;
  assert.deepEqual(local.step, { kind: 'wait', until: 'damp', under: { deposits: ['g/w/cool-0', 'g/w/cool-1', 'g/w/cool-2', 'g/w/cool-3'] }, effect: { kind: 'charge', id: 'g/w/cool' }, authored: true });
  // Until the sky's water under the touches is damp, not the puddle's, which is wetter.
  const { rate } = stampDrying(wetting, paper);
  assert.ok(Math.abs(local.to - local.from - (wetting.defaultWater - wetting.sheen.damp) / rate) < 1e-6);
  assert.ok((1 - wetting.sheen.damp) / rate - (local.to - local.from) > 1);
});
