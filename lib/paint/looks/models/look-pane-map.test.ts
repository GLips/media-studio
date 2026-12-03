import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, SphereGeometry, type Object3D } from 'three';
import { shotCameraLookingAt } from '#lib/picture/shot-camera/models/shot-camera.ts';
import { defineSubjectFromThree, type SubjectThreeAnnotation } from '#lib/paint/subject/models/subject-three.ts';
import { findSubjectPart } from '#lib/paint/subject/models/subject.ts';
import { checkLookLeading, lookLeadFaults } from './look-lead-check.ts';
import { lookPaneMap, type LookPaneMap } from './look-pane-map.ts';
import { lookSurfacePaneCut, type LookPaneCutSettings } from './look-surface-panes.ts';

const camera = shotCameraLookingAt({ frame: { width: 320, height: 320 }, fov: 40, near: 0.1, far: 100 }, { position: [3, 2, 12], target: [0, 0, 0] });
const rules = { minArea: 120, minWidth: 6, minCame: 6 };
const cut: LookPaneCutSettings = { seed: 'test', rule: part => (part === 'button' ? { kind: 'painted' } : { kind: 'cut', area: 2 }) };

/** A box body with a button on its face and an arm swung `swing` radians from its side. */
function figure(swing: number) {
  const material = new MeshBasicMaterial();
  const body = Object.assign(new Mesh(new BoxGeometry(4, 5, 3), material), { name: 'body' });
  const button = Object.assign(new Mesh(new SphereGeometry(0.25), material), { name: 'button' });
  button.position.set(0.5, 1, 1.55);
  const shoulder = Object.assign(new Group(), { name: 'shoulder' });
  shoulder.position.set(2.6, 2, 0);
  shoulder.rotation.z = swing;
  const arm = Object.assign(new Mesh(new CylinderGeometry(0.5, 0.5, 4, 16, 4), material), { name: 'arm' });
  arm.position.y = -2;
  shoulder.add(arm);
  const root = Object.assign(new Group(), { name: 'figure' });
  root.add(body, button, shoulder);
  return defineSubjectFromThree({
    id: 'figure', root, camera, cellPx: 1.5,
    annotations: new Map<Object3D, SubjectThreeAnnotation<'body' | 'button' | 'arm', never>>([
      [body, { kind: 'part', part: 'body' }], [button, { kind: 'part', part: 'button' }], [arm, { kind: 'part', part: 'arm' }],
    ]),
    materials: [{ id: 'clay', localColor: '#a0522d' }],
    parts: [{ id: 'body', material: 'clay' }, { id: 'button', material: 'clay' }, { id: 'arm', material: 'clay' }],
  });
}

const mapOf = (swing: number) => {
  const subject = figure(swing);
  return lookPaneMap(subject, { ...rules, paneOf: lookSurfacePaneCut(subject.surface!, cut) });
};

const bodyPanes = (map: LookPaneMap) => new Set(map.pieces.filter(p => p.pane.part === 'body').map(p => p.pane.key));
const square = (x: number, y: number, size: number) => [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];

test('every pose keeps a window\'s rules, and a part the pose leaves still keeps its panes', () => {
  const rest = mapOf(0), raised = mapOf(-1.2);
  for (const [map, label] of [[rest, 'rest'], [raised, 'raised']] as const) checkLookLeading(map, rules, label);
  assert.ok(bodyPanes(rest).size >= 6, 'the box is cut into several panes');
  // The arm swings away from the box's face, so the body shows the same panes either way.
  assert.deepEqual(bodyPanes(raised), bodyPanes(rest));
});

test('detail ruled painted is painted onto the pane around it, with no lead of its own', () => {
  const map = mapOf(0);
  assert.equal(findSubjectPart(figure(0), 'button')?.visibility.kind, 'visible');
  assert.equal(map.pieces.filter(p => p.pane.part === 'button').length, 0);
});

test('the lead check names dead ends, idle lead, narrow glass and small panes, and refuses a drawing with any', () => {
  const map: LookPaneMap = {
    pieces: [{ pane: { kind: 'pane', key: 'a', part: 'p', seed: 1 }, area: 400, rings: [square(0, 0, 20)] },
      { pane: { kind: 'pane', key: 'b', part: 'p', seed: 2 }, area: 60, rings: [square(20, 0, 3)] }],
    joints: [{ x: 10, y: 0 }, { x: 10, y: 8 }],
    cames: [
      // A dead end into piece a, and two parallel cames 2 px apart for 20 px.
      { points: [{ x: 10, y: 0 }, { x: 10, y: 8 }], left: 0, right: 0, closed: false, from: 0, to: 1 },
      { points: [{ x: 20, y: 0 }, { x: 20, y: 20 }], left: 0, right: 1, closed: true },
      { points: [{ x: 22, y: 0 }, { x: 22, y: 20 }], left: 1, right: -1, closed: true },
    ],
  };
  const faults = lookLeadFaults(map, rules);
  assert.equal(faults.stub.length, 2);
  assert.equal(faults.separatesNothing.length, 1);
  assert.ok(faults.parallel.length > 0);
  assert.equal(faults.smallPane.length, 1);
  assert.throws(() => checkLookLeading(map, rules, 'hand-made'), /hand-made: the lead breaks a window's rules: stub ×2/);
});
