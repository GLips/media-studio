import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPaintingDocument } from '#lib/paint/document/models/painting-document-check.ts';
import type { DirectApplication, PaintingDocument } from '#lib/paint/document/models/painting-document.ts';
import { subjectVisible, SUBJECT_HIDDEN, type SubjectArea, type Visibility } from '#lib/paint/subject/models/subject-geometry.ts';
import { defineSubject } from '#lib/paint/subject/models/subject.ts';
import { drawingSchedule } from '#lib/timing/drawings/models/drawing-schedule.ts';
import { subjectFrameFill, subjectFrameMarks, type SubjectFramePaint } from './subject-frame-marks.ts';

const outline = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }];
const hole = [{ x: 2, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 6 }, { x: 2, y: 6 }];
const visible = subjectVisible({ rings: [outline, hole] as const });
const hand = subjectVisible({ rings: [[{ x: 6, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 6, y: 4 }]] as const });
const basis = { origin: { x: 4, y: 4 }, xAxis: { x: 4, y: 0 }, yAxis: { x: 0, y: 4 } };

/** A card with a hole, and a hand over its corner, its front frame `available` or not. */
function card(face: Visibility<SubjectArea> = visible, available = true) {
  return defineSubject({
    id: 'hero', materials: [{ id: 'paper', localColor: '#ffffff' }],
    parts: [{ id: 'card', material: 'paper', visibility: face }, { id: 'hand', material: 'paper', visibility: hand }],
    silhouette: visible,
    frames: [{ id: 'front', owner: 'card', from: { kind: 'projected', status: available ? { kind: 'available', basis } : { kind: 'unavailable', reason: 'edge-on' } } }],
  });
}
const charge = { kind: 'paint', mix: { parts: [{ pigment: '#000000', amount: 1 }], strength: 1 }, opacityCap: 0.8 } as const;
const paint = (token: string): SubjectFramePaint => ({ address: ['fill', 'green'], token, brush: { style: 'gouache', brush: 'round' }, diameterPx: 2, charge });
const schedule = drawingSchedule({ fps: 2 });
const path = (random: () => number) => [{ x: -1, y: random() }, { x: 1, y: -random() }];
/** A path lying wholly in the card's hole: on the frame, none of it on the card. */
const inHole = () => [{ x: -0.25, y: 0 }, { x: 0.25, y: 0 }];
const strokeOf = (applications: DirectApplication[]) => {
  const [application] = applications;
  assert.ok(application?.kind === 'stroke');
  return application;
};

test('a new drawing changes the stroke under the same key, keyed by the owner, and seeking back restores it', () => {
  const draw = (time: number) => strokeOf(subjectFrameMarks(card(), 'front', paint(schedule.at(time).token), path));
  const next = draw(0.5), first = draw(0);
  assert.equal(first.key, next.key);
  assert.match(first.key ?? '', /hero\.part:card\.fill\.green/);
  assert.notDeepEqual(first.subpaths, next.subpaths);
  assert.deepEqual(draw(0.7), next);
});

test('by default paint clips to the plane and the owner including holes; an unseen frame or owner lays nothing', () => {
  const stroke = strokeOf(subjectFrameMarks(card(), 'front', paint('held'), path));
  assert.deepEqual(stroke.clips, [{ region: { kind: 'polygon', rings: [outline] } }, { region: { kind: 'polygon', rings: [outline, hole] } }]);
  // The compile shares a clip's texture between marks only when their regions are one object.
  const subject = card(), [a, b] = [paint('one'), paint('two')].map((each) => strokeOf(subjectFrameMarks(subject, 'front', each, path)));
  assert.equal(a.clips?.[0].region, b.clips?.[0].region);
  assert.deepEqual(subjectFrameMarks(card(SUBJECT_HIDDEN), 'front', paint('held'), path), []);
  assert.deepEqual(subjectFrameMarks(card(visible, false), 'front', paint('held'), path), []);
});

test('an overhang leaves the outline and the square yet stops at other parts, and its reach lays on a dry medium', () => {
  const options = { square: { kind: 'overhang' }, outline: { kind: 'overhang', reachPx: 3 } } as const;
  const stroke = strokeOf(subjectFrameMarks(card(), 'front', paint('held'), () => [{ x: -1.4, y: 0 }, { x: 1.4, y: 0.2 }], options));
  assert.deepEqual(stroke.clips, [{ region: { kind: 'polygon', rings: [outline, hole] }, edge: { kind: 'bleed', reachPx: 3 } }]);
  assert.deepEqual(stroke.reserves, [{ kind: 'region', region: { kind: 'polygon', rings: hand.geometry.rings } }]);
  assert.throws(() => subjectFrameMarks(card(), 'front', paint('held'), () => [{ x: -1.4, y: 0 }, { x: 1, y: 0 }]), /local square/);
  const document: PaintingDocument = { widthPx: 12, heightPx: 12, paper: { color: '#ffffff', absorbency: 0.3 }, medium: 'gouache',
    layers: [{ key: 'marks', washes: [{ key: 'marks.pass', wetHistory: false, applications: [stroke] }] }] };
  assert.deepEqual(checkPaintingDocument(document).problems.filter(({ severity }) => severity === 'error'), []);
});

test('hidden paint drops, fades with what shows of it, or paints over what hides it; a fill attaches as a stroke does', () => {
  assert.deepEqual(subjectFrameMarks(card(), 'front', paint('held'), inHole), []);
  const faded = strokeOf(subjectFrameMarks(card(), 'front', paint('held'), inHole, { hidden: 'fade' }));
  assert.equal(faded.charge.kind === 'paint' && faded.charge.opacityCap, 0);
  assert.equal(faded.clips?.length, 2);
  const over = strokeOf(subjectFrameMarks(card(), 'front', paint('held'), inHole, { hidden: 'over' }));
  assert.deepEqual(over.clips, [{ region: { kind: 'polygon', rings: [outline] } }]);
  const [fill] = subjectFrameFill(card(), 'front', paint('held'), () => [[{ x: -1, y: -1 }, { x: 0, y: -1 }, { x: 0, y: 0 }]]);
  assert.ok(fill.kind === 'fill');
  assert.deepEqual(fill.area.region, { kind: 'polygon', rings: [[{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }]] });
  assert.equal(fill.clips?.length, 2);
});
