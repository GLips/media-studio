import assert from 'node:assert/strict';
import { test } from 'node:test';
import { subjectVisible, SUBJECT_HIDDEN } from '#lib/paint/subject/models/subject-geometry.ts';
import { defineSubject, findSubjectFrame, findSubjectPart } from '#lib/paint/subject/models/subject.ts';
import { drawingSchedule } from '#lib/timing/drawings/models/drawing-schedule.ts';
import { subjectFrameMarks, subjectMarkFadedCharge } from './subject-frame-marks.ts';
import { subjectPaintKey } from './subject-painter.ts';

const outline = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }];
const hole = [{ x: 2, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 6 }, { x: 2, y: 6 }];
const visible = subjectVisible({ rings: [outline, hole] as const });
const hand = subjectVisible({ rings: [[{ x: 6, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 6, y: 4 }]] as const });
const basis = { origin: { x: 4, y: 4 }, xAxis: { x: 4, y: 0 }, yAxis: { x: 0, y: 4 } };
const card = defineSubject({
  id: 'hero', materials: [{ id: 'paper', localColor: '#ffffff' }],
  parts: [{ id: 'card', material: 'paper', visibility: visible }, { id: 'hand', material: 'paper', visibility: hand }],
  silhouette: visible, frames: [{ id: 'front', owner: 'card', from: { kind: 'projected', status: { kind: 'available', basis } } }],
});
const frame = findSubjectFrame(card, 'front')!;
const cardPart = findSubjectPart(card, 'card')!;
const key = subjectPaintKey(card.id, [cardPart.ref, 'fill', 'green']);
const schedule = drawingSchedule({ fps: 2 });
const path = (random: () => number) => [{ x: -1, y: random() }, { x: 1, y: -random() }];
/** A path lying wholly in the card's hole: on the frame, none of it on the card. */
const inHole = () => [{ x: -0.25, y: 0 }, { x: 0.25, y: 0 }];

test('a new drawing changes the stroke under the same document key and seeking back restores it', () => {
  const draw = (time: number) => subjectFrameMarks(frame, visible, key, schedule.at(time).token, path)[0].stroke;
  const next = draw(0.5), first = draw(0);
  assert.equal(first.key, next.key);
  assert.notDeepEqual(first.subpaths, next.subpaths);
  assert.deepEqual(draw(0.7), next);
});

test('by default the brush clips to the plane and the owner including holes; absent surfaces drop the application', () => {
  const [{ stroke }] = subjectFrameMarks(frame, visible, key, 'held', path);
  assert.deepEqual(stroke.clips, [{ region: { kind: 'polygon', rings: [outline] } }, { region: { kind: 'polygon', rings: [outline, hole] } }]);
  assert.deepEqual(subjectFrameMarks(frame, SUBJECT_HIDDEN, key, 'held', path), []);
  assert.deepEqual(subjectFrameMarks({ ...frame, status: { kind: 'unavailable', reason: 'edge-on' } }, visible, key, 'held', path), []);
});

test('an overhang leaves the outline yet stops at every other part, and a feather fades inside it', () => {
  const [{ stroke }] = subjectFrameMarks(frame, visible, key, 'held', path, {
    square: { kind: 'overhang' }, outline: { kind: 'overhang', reachPx: 3 }, occluders: card,
  });
  assert.deepEqual(stroke.clips, [{ region: { kind: 'polygon', rings: [outline, hole] }, edge: { kind: 'bleed', reachPx: 3 } }]);
  assert.deepEqual(stroke.reserves, [{ kind: 'region', region: { kind: 'polygon', rings: hand.geometry.rings } }]);
  const [feathered] = subjectFrameMarks(frame, visible, key, 'held', path, { outline: { kind: 'feather', widthPx: 2 } });
  assert.deepEqual(feathered.stroke.clips[1].edge, { kind: 'feather', widthPx: 2 });
});

test('a hidden mark drops, keeps its place, or paints over what hides it; its shown share fades its charge', () => {
  assert.deepEqual(subjectFrameMarks(frame, visible, key, 'held', inHole), []);
  const [kept] = subjectFrameMarks(frame, visible, key, 'held', inHole, { hidden: 'keep' });
  assert.equal(kept.shown, 0);
  assert.equal(kept.stroke.clips.length, 2);
  const [over] = subjectFrameMarks(frame, SUBJECT_HIDDEN, key, 'held', inHole, { hidden: 'over' });
  assert.deepEqual(over.stroke.clips, [{ region: { kind: 'polygon', rings: [outline] } }]);
  const charge = { kind: 'paint', mix: { parts: [{ pigment: '#000000', amount: 1 }], strength: 1 }, opacityCap: 0.8 } as const;
  assert.equal(subjectMarkFadedCharge(charge, kept.shown).opacityCap, 0);
  assert.equal(subjectMarkFadedCharge(charge, 1).opacityCap, 0.8);
});
