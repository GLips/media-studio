import { performance } from '#lib/platform/tuning/models/move.ts';
import { drawingSchedule } from '#lib/timing/drawings/models/drawing-schedule.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STAMP_BRUSH_UNMEASURED, stampLinearDynamics, type StampBrush } from '#lib/paint/brush/models/stamp-brush.ts';
import { stampFramePlan } from './stamp-frame-plan.ts';
import { stampPaintRecipe } from './stamp-paint-recipe.ts';
import { compileStampPaintRecipe } from './stamp-paint-recipe-compile.ts';
import type { StampPaintFrameState } from './stamp-paint-frame-state.ts';
import type { PaintMaterial } from '#lib/paint/materials/models/paint-material.ts';
import type { StampPaintEnvironment } from './stamp-paint-recipe-types.ts';
import { PAINT_MEDIA } from '#lib/paint/materials/models/paint-medium.ts';
import { WATERCOLOUR_PIGMENTS } from '#lib/paint/materials/models/paint-watercolour-pigments.ts';

const WET: StampPaintEnvironment = { paper: { color: '#ffffff' }, mixing: { kind: 'pigment', medium: PAINT_MEDIA.watercolour, pigments: WATERCOLOUR_PIGMENTS } };

const brush: StampBrush = {
  profile: STAMP_BRUSH_UNMEASURED,
  name: 'Round',
  blend: 'normal',
  accumulation: { kind: 'glaze', build: 0 },
  tip: { image: { kit: 'wash', pack: 'vvds', file: 'tips/round.png' }, roundness: 1, sampling: 'isotropic' },
  spacing: 0.25,
  stepping: 'spread',
  dynamics: stampLinearDynamics({}),
  scatter: { count: 1, radius: 0, lateral: 0 },
  rotation: { angle: 0, randomStart: false },
  flip: { x: false, y: false },
  blur: { amount: 0, jitter: 0 },
  taper: { start: 0, end: 0, size: 1, opacity: 1, shape: 0, pressure: 0 },
  falloff: 0,
  flow: 1,
};
const ink: PaintMaterial = { kind: 'color', color: '#203040' };

/** A still ground, then a boat sailing 100 px right from 1 s to 3 s, each two strokes. */
const painting = compileStampPaintRecipe(stampPaintRecipe(WET, (paint) => {
  paint.group('ground', { composite: 'glaze', opacity: 1 }, (group) => group.passage('wash', { wetHistory: false }, (pass) => {
    pass.stroke('a', { brush, well: { paint: ink }, size: 10, path: [{ x: 0, y: 0 }, { x: 50, y: 0 }] });
    pass.stroke('b', { brush, well: { paint: ink }, size: 10, path: [{ x: 0, y: 20 }, { x: 50, y: 20 }] });
  }));
  paint.group('boat', { composite: 'opaque', motion: { x: performance(0, [{ at: 1, duration: 2, to: 100 }]) } }, (group) => group.passage('hull', { wetHistory: false }, (pass) => {
    pass.stroke('a', { brush, well: { paint: ink }, size: 10, path: [{ x: 0, y: 50 }, { x: 50, y: 50 }] });
    pass.stroke('b', { brush, well: { paint: ink }, size: 10, path: [{ x: 0, y: 60 }, { x: 50, y: 60 }] });
  }));
}));
const planAt = (t: number, state?: StampPaintFrameState) => stampFramePlan(painting, t, state);
test("a group's recipe motion is its lay, and a lay given as well is an error, not a second move", () => {
  assert.deepEqual(planAt(2)[1].lay?.placement, { x: 50, y: 0, rotation: 0, scale: 1 });
  assert.throws(() => planAt(2, new Map([['boat', { lay: { placement: { x: 1, y: 0, rotation: 0, scale: 1 }, pivot: { x: 0, y: 0 } } }]])), /boat's frame state gives its lay, and so does its recipe/);
});

/** A ground, a sac whose stroke lies at `sacY`, and a sky after it, each one stroke; the sky boiling when `boil`. */
const sacPainting = (sacY = 50, sacStroke = 'a', boil = false) => compileStampPaintRecipe(stampPaintRecipe(WET, (paint) => {
  paint.group('ground', { composite: 'glaze', opacity: 1 }, (group) => group.passage('wash', { wetHistory: false }, (pass) => pass.stroke('a', { brush, well: { paint: ink }, size: 10, path: [{ x: 0, y: 0 }, { x: 50, y: 0 }] })));
  paint.group('sac', { composite: 'glaze', opacity: 1 }, (group) => group.passage('body', { wetHistory: false }, (pass) => {
    pass.stroke(sacStroke, { brush, well: { paint: ink }, size: 10, path: [{ x: 0, y: sacY }, { x: 50, y: sacY }] });
  }));
  paint.group('sky', { composite: 'glaze', opacity: 1, ...(boil && { boil: drawingSchedule({ fps: 12 }) }) }, (group) => group.passage('wash', { wetHistory: false }, (pass) => pass.stroke('a', { brush, well: { paint: ink }, size: 10, path: [{ x: 0, y: 90 }, { x: 50, y: 90 }] })));
}));

test('a boiling group reads its drawing schedule and an explicit mark choice takes precedence', () => {
  const sac = sacPainting(50, 'a', true);
  const at = (t: number, state?: StampPaintFrameState) => stampFramePlan(sac, t, state)[2].marks;
  // On twos at 24 fps: 1/24 s is still epoch 0, 2/24 s epoch 1, whatever the render's rate.
  assert.deepEqual([at(1 / 24), at(2 / 24), at(1)], [{ kind: 'written', token: 'initial/0' }, { kind: 'written', token: 'initial/1' }, { kind: 'written', token: 'initial/12' }]);
  assert.deepEqual(at(1, new Map([['sky', { marks: { kind: 'written' } }]])), { kind: 'written' });
  assert.throws(() => at(1, new Map([['sac', { marks: { kind: 'written', token: 'cel' } }]])), /redraw token needs a group compiled with a boil/);
});

test("a live group's film is keyed by its marks' key, and marks that aren't the group re-placed are refused", () => {
  const sac = sacPainting(), posed = (y: number) => sacPainting(y).groups[1];
  const live = (y: number): StampPaintFrameState => new Map([['sac', { marks: { kind: 'live', marks: posed(y), key: `pose ${y}` } }]]);
  const at = (state?: StampPaintFrameState) => stampFramePlan(sac, 1, state);
  assert.notEqual(at(live(60))[1].paintKey, at(live(70))[1].paintKey);
  assert.equal(at(live(60))[1].paintKey, at(live(60))[1].paintKey);
  assert.equal(at(new Map([['sac', { visibility: 0 }]]))[1].paintKey, 'hidden');
  assert.throws(() => at(new Map([['sac', { marks: { kind: 'live', marks: sacPainting(60, 'b').groups[1], key: 'renamed' } }]])), /isn't sac\/body\/a as written/);
  assert.throws(() => at(new Map([['moon', { visibility: 0.5 }]])), /no group of/);
});

test("a group's glow is checked, a glow of amount 0 drawn as none", () => {
  const sac = sacPainting(), sacPlan = (state: StampPaintFrameState) => stampFramePlan(sac, 9, state);
  const glow = { amount: 1, threshold: 0.5 };
  assert.equal(sacPlan(new Map([['sac', { glow: { ...glow, amount: 0 } }]]))[1].glow, null);
  assert.throws(() => sacPlan(new Map([['sac', { glow: { ...glow, threshold: 2 } }]])), /sac's glow/);
});
