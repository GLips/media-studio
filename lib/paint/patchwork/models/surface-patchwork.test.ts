import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, SphereGeometry, TorusGeometry, type Object3D } from 'three';
import { shotCameraLookingAt } from '#lib/picture/shot-camera/models/shot-camera.ts';
import { defineSubjectFromThree, type SubjectThreeAnnotation } from '#lib/paint/subject/models/subject-three.ts';
import { findSubjectPart } from '#lib/paint/subject/models/subject.ts';
import { checkPatchwork, patchworkFaults, patchworkNarrows } from './patchwork-check.ts';
import { surfacePatchwork, type Patchwork, type PatchworkNetwork } from './surface-patchwork.ts';
import { surfacePatchCut, type SurfacePatchCutSettings } from './surface-patch-cut.ts';

const camera = shotCameraLookingAt({ frame: { width: 320, height: 320 }, fov: 40, near: 0.1, far: 100 }, { position: [3, 2, 12], target: [0, 0, 0] });
const minimums = { minArea: 120, minWidth: 6, minBorder: 6 };
const drawing = { ...minimums, grazingNormalZ: 0.3, closeGapsUnder: minimums.minWidth };
const cut: SurfacePatchCutSettings = { seed: 'test', rule: part => (part === 'button' ? { kind: 'absorbed' } : { kind: 'cut', area: 2 }) };

/**
 * A box body with a button and a painted-on band across its face, and an arm swung `swing` radians from its side,
 * `armLength` long at rest.
 */
function figure(swing: number, armLength = 4) {
  const material = new MeshBasicMaterial();
  const body = Object.assign(new Mesh(new BoxGeometry(4, 5, 3), material), { name: 'body' });
  const button = Object.assign(new Mesh(new SphereGeometry(0.25), material), { name: 'button' });
  button.position.set(0.5, 1, 1.55);
  const band = Object.assign(new Mesh(new BoxGeometry(4.02, 0.8, 3.02), material), { name: 'band' });
  band.position.y = -1;
  const shoulder = Object.assign(new Group(), { name: 'shoulder' });
  shoulder.position.set(2.6, 2, 0);
  shoulder.rotation.z = swing;
  const arm = Object.assign(new Mesh(new CylinderGeometry(0.5, 0.5, armLength, 16, 4), material), { name: 'arm' });
  arm.position.y = -2;
  shoulder.add(arm);
  const root = Object.assign(new Group(), { name: 'figure' });
  root.add(body, band, button, shoulder);
  return defineSubjectFromThree({
    id: 'figure', root, camera, cellPx: 1.5,
    annotations: new Map<Object3D, SubjectThreeAnnotation<'body' | 'button' | 'arm', 'band'>>([
      [body, { kind: 'part', part: 'body' }], [band, { kind: 'region', feature: 'band' }], [button, { kind: 'part', part: 'button' }], [arm, { kind: 'part', part: 'arm' }],
    ]),
    materials: [{ id: 'clay', localColor: '#a0522d' }, { id: 'cream', localColor: '#f4ecd0' }],
    parts: [{ id: 'body', material: 'clay' }, { id: 'button', material: 'clay' }, { id: 'arm', material: 'clay' }],
    features: [{ kind: 'region', id: 'band', owner: 'body', material: 'cream' }],
  });
}

const mapOf = (swing: number) => {
  const subject = figure(swing);
  return surfacePatchwork(subject, { ...drawing, cut: surfacePatchCut(subject.surface!, cut), regionPatches: ['band'] });
};

const bodyPatches = (map: Patchwork) => new Set(map.pieces.filter(p => p.patch.part === 'body').map(p => p.patch.key));
const bandPatches = (map: Patchwork) => map.pieces.filter(p => p.patch.region === 'band');
const square = (x: number, y: number, size: number) => [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];

test('every pose keeps the patchwork\'s minimums, and a part the pose leaves still keeps its patches', () => {
  const rest = mapOf(0), raised = mapOf(-1.2);
  for (const [map, label] of [[rest, 'rest'], [raised, 'raised']] as const) checkPatchwork(map, minimums, label);
  assert.ok(bodyPatches(rest).size >= 6, 'the box is cut into several patches');
  // The arm swings away from the box's face, so the body shows the same patches either way.
  assert.deepEqual(bodyPatches(raised), bodyPatches(rest));
});

test('a region ruled a patch is a patch of its own, cut along its edge from the patches beneath it', () => {
  const map = mapOf(0), band = bandPatches(map);
  assert.ok(band.length >= 2, 'the band crosses several of the body\'s patches');
  assert.ok(band.every(p => p.patch.part === 'body'));
  // Each piece of band is cut from one body patch, so it names that patch: the band's patches are as stable as the body's.
  const beneath = new Set(band.map(p => p.patch.key.slice(0, p.patch.key.lastIndexOf(','))));
  assert.equal(beneath.size, band.length);
});

test('a part ruled whole is one patch over all its meshes and corners, as a face', () => {
  const subject = figure(-1.2), whole: SurfacePatchCutSettings = { ...cut, rule: part => (part === 'body' ? { kind: 'whole' } : cut.rule(part)) };
  const map = surfacePatchwork(subject, { ...drawing, cut: surfacePatchCut(subject.surface!, whole) });
  checkPatchwork(map, minimums, 'whole body');
  // The box shows its front, side and top, and the band's mesh sits over them: one patch all the same.
  assert.equal(bodyPatches(map).size, 1);
});

test('a piece that rests elsewhere than where its patches were cut is refused, not cut anew', () => {
  const draw = (armLength: number) => { const subject = figure(0, armLength); return surfacePatchwork(subject, { ...drawing, cut: surfacePatchCut(subject.surface!, cut) }); };
  draw(4);
  // The same mesh, rebuilt longer: its patches would reshuffle by whichever drawing came first.
  assert.throws(() => draw(4.5), /rests elsewhere in this drawing than in the one it was cut on/);
});

test('detail ruled absorbed goes into the patch around it, with no border of its own', () => {
  const map = mapOf(0);
  assert.equal(findSubjectPart(figure(0), 'button')?.visibility.kind, 'visible');
  assert.equal(map.pieces.filter(p => p.patch.part === 'button').length, 0);
});

test('the patchwork check names dead ends, self borders, narrow pieces and small pieces, and refuses a drawing with any', () => {
  const map: PatchworkNetwork = {
    pieces: [{ patch: { kind: 'patch', key: 'a', part: 'p', seed: 1 }, area: 400, rings: [square(0, 0, 20)] },
      { patch: { kind: 'patch', key: 'b', part: 'p', seed: 2 }, area: 400, rings: [[{ x: 20, y: 0 }, { x: 22, y: 0 }, { x: 22, y: 200 }, { x: 20, y: 200 }]] },
      { patch: { kind: 'patch', key: 'c', part: 'p', seed: 3 }, area: 9, rings: [square(40, 0, 3)] }],
    junctions: [{ x: 10, y: 0 }, { x: 10, y: 8 }],
    borders: [
      // A dead end into piece a, and two parallel borders 2 px apart for 200 px, a neck no tip's worth of lead covers.
      { points: [{ x: 10, y: 0 }, { x: 10, y: 8 }], left: 0, right: 0, closed: false, from: 0, to: 1 },
      { points: [{ x: 20, y: 0 }, { x: 20, y: 200 }], left: 0, right: 1, closed: true },
      { points: [{ x: 22, y: 0 }, { x: 22, y: 200 }], left: 1, right: -1, closed: true },
    ],
  };
  const faults = patchworkFaults(map, minimums);
  assert.equal(faults.deadEnd.length, 2);
  assert.equal(faults.selfBorder.length, 1);
  assert.ok(faults.narrow.length > 0);
  assert.equal(faults.smallPiece.length, 1);
  assert.throws(() => checkPatchwork(map, minimums, 'hand-made'), /hand-made: breaks the patchwork's minimums: deadEnd ×2/);
});

test('a merge the drawing before made holds while the patch stays small, so its borders don\'t flicker', () => {
  // Cut finer than the other tests, so some patches show between the minimum and the carry band.
  const subject = figure(0), fine: SurfacePatchCutSettings = { ...cut, rule: part => (part === 'button' ? { kind: 'absorbed' } : { kind: 'cut', area: 0.6 }) };
  const settings = { ...drawing, cut: surfacePatchCut(subject.surface!, fine) };
  const alone = surfacePatchwork(subject, settings);
  // The smallest patch, which this drawing alone keeps, and a patch it borders.
  const small = alone.pieces.map((piece, p) => ({ piece, p }))
    .toSorted((a, b) => a.piece.area - b.piece.area)[0];
  assert.ok(small.piece.area < 4 * minimums.minArea, 'the fixture shows a patch small enough to carry');
  const border = alone.borders.find(b => (b.left === small.p || b.right === small.p) && Math.min(b.left, b.right) >= 0)!;
  const into = alone.pieces[border.left === small.p ? border.right : border.left].patch;
  const carried = surfacePatchwork(subject, settings, { ...alone, mergedInto: new Map([[small.piece.patch.key, into]]) });
  checkPatchwork(carried, minimums, 'carried');
  assert.ok(!carried.pieces.some(piece => piece.patch.key === small.piece.patch.key));
  assert.equal(carried.mergedInto.get(small.piece.patch.key)?.key, into.key, 'the next drawing carries it on');
  // A patch it doesn't touch in this drawing can't take it: it would wear that patch inside its own borders.
  const apart = alone.pieces.find((piece, p) => p !== small.p && !alone.borders.some(b => [b.left, b.right].includes(small.p) && [b.left, b.right].includes(p)))!.patch;
  const kept = surfacePatchwork(subject, settings, { ...alone, mergedInto: new Map([[small.piece.patch.key, apart]]) });
  assert.ok(kept.pieces.some(piece => piece.patch.key === small.piece.patch.key));
});

test('a narrow belongs to the piece it pinches, and a tip of a piece under minArea is no narrow', () => {
  const patch = { kind: 'patch', key: 'cord', part: 'p', seed: 1 } as const;
  // A hairpin 2 px thick, bent round on itself, with vertices only at its corners: one border, piece one side, outside the other, all along it. Outside
  // lies 10 px across between its arms, so only the piece is narrow.
  const hairpin = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 14 }, { x: 0, y: 14 }, { x: 0, y: 12 }, { x: 198, y: 12 }, { x: 198, y: 2 }, { x: 0, y: 2 }];
  const bent: PatchworkNetwork = { pieces: [{ patch, area: 820, rings: [hairpin] }], junctions: [], borders: [{ points: [...hairpin, hairpin[0]], left: -1, right: 0, closed: true }] };
  const narrows = patchworkNarrows(bent, minimums);
  assert.ok(narrows.length > 0 && narrows.every(n => n.piece === 0));
  // A loop of glass 2 px wide round an eye, its corners its only vertices: thin all round, outline to hole.
  const outer = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], eye = [{ x: 2, y: 2 }, { x: 2, y: 98 }, { x: 98, y: 98 }, { x: 98, y: 2 }];
  const loop: PatchworkNetwork = { pieces: [{ patch, area: 784, rings: [outer, eye] }], junctions: [], borders: [{ points: outer, left: -1, right: 0, closed: true }, { points: eye, left: -1, right: 0, closed: true }] };
  assert.ok(patchworkNarrows(loop, minimums).some(n => n.piece === 0));
  // A wedge whose last 4 px narrow under minWidth cuts off a tip a few px² big, which the lead covers.
  const wedge = [{ x: 0, y: 0 }, { x: 40, y: 10 }, { x: 0, y: 20 }];
  const tipped: PatchworkNetwork = { pieces: [{ patch, area: 400, rings: [wedge] }], junctions: [], borders: [{ points: [...wedge, wedge[0]], left: -1, right: 0, closed: true }] };
  assert.deepEqual(patchworkNarrows(tipped, minimums), []);
});

test('a cord thinner than minWidth hanging off a body keeps its glass to its end, straight or looped', () => {
  const head = shotCameraLookingAt({ frame: { width: 320, height: 320 }, fov: 40, near: 0.1, far: 100 }, { position: [0, 0, 12], target: [0, 0, 0] });
  const lowestGlass = (loop: boolean, swing: number) => {
    const material = new MeshBasicMaterial(), root = Object.assign(new Group(), { name: 'figure' }), hang = Object.assign(new Group(), { name: 'hang' });
    const body = Object.assign(new Mesh(new BoxGeometry(3, 2, 2), material), { name: 'body' });
    const cord = Object.assign(new Mesh(loop ? new TorusGeometry(0.8, 0.03, 8, 48) : new CylinderGeometry(0.03, 0.03, 3, 8, 8), material), { name: 'cord' });
    body.position.y = 1.5;
    hang.position.y = 0.5;
    hang.rotation.z = swing;
    cord.position.y = loop ? -0.8 : -1.5;
    hang.add(cord);
    root.add(body, hang);
    const subject = defineSubjectFromThree({
      id: 'figure', root, camera: head, cellPx: 1.5,
      annotations: new Map<Object3D, SubjectThreeAnnotation<'body' | 'cord', never>>([[body, { kind: 'part', part: 'body' }], [cord, { kind: 'part', part: 'cord' }]]),
      materials: [{ id: 'clay', localColor: '#a0522d' }], parts: [{ id: 'body', material: 'clay' }, { id: 'cord', material: 'clay' }], features: [],
    });
    const map = surfacePatchwork(subject, { ...drawing, cut: surfacePatchCut(subject.surface!, { seed: 'test', rule: part => (part === 'cord' ? { kind: 'whole' } : { kind: 'cut', area: 2 }) }) });
    return Math.max(...map.pieces.flatMap(p => p.rings.flat().map(v => v.y)));
  };
  // The straight cord's end sits near y 252 on the frame, the loop's foot near 205; the body ends near 160.
  for (const swing of [0, 0.3]) {
    assert.ok(lowestGlass(false, swing) > 240, `straight cord at swing ${swing}`);
    assert.ok(lowestGlass(true, swing) > 195, `looped cord at swing ${swing}`);
  }
});
