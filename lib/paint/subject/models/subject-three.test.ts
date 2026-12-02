import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bone, DoubleSide, Float32BufferAttribute, Uint16BufferAttribute, Group, InstancedMesh, Mesh, MeshBasicMaterial, Path, PlaneGeometry, Shape, ShapeGeometry, Skeleton, SkinnedMesh, SphereGeometry, Vector2, Vector3, type Object3D } from 'three';
import { shotCameraLookingAt, shotCameraProject } from '#lib/picture/shot-camera/models/shot-camera.ts';
import { subjectFramePoint } from './subject-frame.ts';
import { subjectSampleAt, subjectVisibleRuns } from './subject-three-raster.ts';
import { subjectAreaBox } from './subject-geometry.ts';
import { defineSubjectFromThree, projectSubjectFromThree, type SubjectThreeAnnotation } from './subject-three.ts';
import { findSubjectFeature, findSubjectPart } from './subject.ts';

const camera = shotCameraLookingAt({ frame: { width: 100, height: 100 }, fov: 40, near: 0.1, far: 100 }, { position: [0, 0, 10], target: [0, 0, 0] });
const square = (half: number) => [new Vector2(-half, -half), new Vector2(half, -half), new Vector2(half, half), new Vector2(-half, half)];
const placed = <O extends Object3D>(object: O, z: number) => {
  object.position.z = z;
  return object;
};

/** A 6 × 6 card, a 4 × 4 frame with a 2 × 2 window in front of it, a line across the card, and a tab hidden behind it all. */
function framedCard() {
  const material = new MeshBasicMaterial();
  const card = placed(new Mesh(new PlaneGeometry(6, 6), material), 0);
  const outline = new Shape(square(2));
  outline.holes.push(new Path(square(1)));
  const frame = placed(new Mesh(new ShapeGeometry(outline), material), 1);
  const line = placed(new Group(), 0.01);
  const tab = placed(new Mesh(new PlaneGeometry(1, 1), material), -1);
  const root = new Group();
  root.add(card, frame, line, tab);
  const annotations = new Map<Object3D, SubjectThreeAnnotation<'card' | 'frame' | 'tab', 'card-line' | 'frame-outline' | 'tab-mark'>>([
    [card, { kind: 'part', part: 'card' }], [frame, { kind: 'part', part: 'frame' }], [tab, { kind: 'part', part: 'tab' }],
    [line, { kind: 'path', feature: 'card-line', centerline: { points: [[-2.5, 0, 0], [2.5, 0, 0]], closed: false } }],
  ]);
  return defineSubjectFromThree({
    id: 'framed-card', root, camera, cellPx: 0.5, annotations,
    materials: [{ id: 'paper', localColor: '#f0ead8' }],
    parts: [{ id: 'card', material: 'paper' }, { id: 'frame', material: 'paper', outline: 'frame-outline' }, { id: 'tab', material: 'paper' }],
    features: [
      { kind: 'path', id: 'card-line', owner: 'card', line: 'authored' },
      { kind: 'landmark', id: 'tab-mark', owner: 'tab', at: { object: tab, point: [0, 0, 0] } },
    ],
  });
}

test('an occluder cuts holes and pieces: the card shows round the frame and through its window, and the frame hides the line', () => {
  const subject = framedCard();
  const rings = (id: string) => {
    const visibility = findSubjectPart(subject, id)?.visibility;
    return visibility?.kind === 'visible' ? visibility.geometry.rings.length : 0;
  };
  assert.equal(rings('card'), 3, 'the card\'s outer edge, the frame\'s outer edge as a hole, and the window as a piece');
  assert.equal(rings('frame'), 2, 'the frame and its window');
  const runs = (id: string) => {
    const feature = findSubjectFeature(subject, id);
    return feature?.kind === 'path' && feature.visibility.kind === 'visible' ? feature.visibility.geometry.runs : [];
  };
  assert.equal(runs('card-line').length, 3, 'left of the frame, through the window, right of it');
  // The frame stands in front of the card all round, so its hull line shows on both its edges, each a closed loop.
  assert.deepEqual(runs('frame-outline').map(({ closed }) => closed), [true, true]);
});

test('the surface names the part seen at each sample: the card through the window, the frame round it, none past the card', () => {
  const subject = framedCard(), { layout, part } = subject.surface!, ids = [...subject.parts.keys()];
  const pointOnFrame = shotCameraProject(camera, [1.5, 0, 1])!;
  const projector = subject.surface!.projector!;
  assert.equal(projector.addressAt(pointOnFrame)?.part, 'frame');
  const behind = projector.addressOnPart?.(pointOnFrame, 'card');
  assert.ok(behind?.part === 'card');
  assert.ok(projector.project(behind)!.depth > projector.project(projector.addressAt(pointOnFrame)!)!.depth);
  assert.equal(projector.addressOnPart?.(pointOnFrame, 'tab'), undefined);
  const seenAt = (point: [number, number, number]) => ids[part[subjectSampleAt(layout, shotCameraProject(camera, point)!)]];
  assert.deepEqual([seenAt([0, 0, 0]), seenAt([1.5, 0, 1]), seenAt([2.5, 0, 0]), seenAt([3.5, 0, 0])], ['card', 'frame', 'card', undefined]);
});

test('an edge-on loop keeps the full line across its seam and disappears when it shrinks below a sample', () => {
  const grid = { x0: 0, y0: 0, columns: 20, rows: 20, cell: 1 };
  const loop = [{ x: 8, y: 4.01 }, { x: 12, y: 4 }, { x: 8, y: 3.99 }, { x: 4, y: 4 }];
  const visible = loop.map(() => true);
  assert.deepEqual(subjectVisibleRuns(grid, loop, visible, true), [{ points: [loop[3], loop[1]], closed: false }]);
  assert.deepEqual(subjectVisibleRuns(grid, loop.map(p => ({ x: 8, y: p.y })), visible, true), []);
});

test('a part hidden behind others keeps its id and place, and its landmark hides with it', () => {
  const subject = framedCard();
  assert.deepEqual([...subject.parts.keys()], ['card', 'frame', 'tab']);
  assert.deepEqual(findSubjectPart(subject, 'tab')?.visibility, { kind: 'hidden' });
  assert.deepEqual(findSubjectFeature(subject, 'tab-mark')?.visibility, { kind: 'hidden' });
  assert.deepEqual([...subject.features.keys()], ['card-line', 'tab-mark', 'frame-outline']);
});

test('normals are unit length and face the viewer; a single-sided back face is culled, a double-sided one turned to the viewer', () => {
  const material = new MeshBasicMaterial(), doubled = new MeshBasicMaterial({ side: DoubleSide });
  const ball = new Mesh(new SphereGeometry(2, 48, 24), material);
  const away = placed(new Mesh(new PlaneGeometry(1, 1), material), 0), turned = placed(new Mesh(new PlaneGeometry(1, 1), doubled), 0);
  away.rotation.y = turned.rotation.y = Math.PI;
  away.position.x = -3; turned.position.x = 3;
  const root = new Group();
  root.add(ball, away, turned);
  const result = projectSubjectFromThree({
    id: 'ball', root, camera, cellPx: 1, annotations: new Map<Object3D, SubjectThreeAnnotation<'ball' | 'away' | 'turned', never>>([[ball, { kind: 'part', part: 'ball' }], [away, { kind: 'part', part: 'away' }], [turned, { kind: 'part', part: 'turned' }]]),
    materials: [{ id: 'clay', localColor: '#a0522d' }],
    parts: [{ id: 'ball', material: 'clay' }, { id: 'away', material: 'clay' }, { id: 'turned', material: 'clay' }],
  });
  assert.ok(result.ok);
  assert.deepEqual(result.diagnostics?.map(d => [d.severity, d.code, d.address]), [0, 1, 2].map(i => ['warning', 'invalid-evidence', `root/[${i}]`]));
  const { surface, parts } = result.value;
  assert.ok(surface);
  const { coverage, normals, layout } = surface;
  let covered = 0;
  for (let k = 0; k < coverage.length; k++) {
    if (coverage[k] <= 0) continue;
    covered++;
    assert.ok(Math.abs(Math.hypot(normals[3 * k], normals[3 * k + 1], normals[3 * k + 2]) - 1) < 1e-4);
    assert.ok(normals[3 * k + 2] > 0);
  }
  assert.ok(covered > 0);
  const centre = (layout.rows >> 1) * layout.columns + (layout.columns >> 1);
  assert.ok(normals[3 * centre + 2] > 0.999, 'the ball faces the viewer at its middle');
  assert.deepEqual([...parts.values()].map(({ visibility }) => visibility.kind), ['visible', 'hidden', 'visible']);
});

const nearPoint = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y) < 1;

test('a skinned mesh projects where its bent bone puts it, a morph where its weight does, and an instanced mesh is refused', () => {
  const material = new MeshBasicMaterial();
  const skinGeometry = new PlaneGeometry(1, 1), corners = skinGeometry.getAttribute('position').count;
  skinGeometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(4 * corners), 4));
  skinGeometry.setAttribute('skinWeight', new Float32BufferAttribute(Array.from({ length: corners }, () => [1, 0, 0, 0]).flat(), 4));
  const arm = Object.assign(new SkinnedMesh(skinGeometry, material), { name: 'arm' }), bone = new Bone();
  arm.add(bone);
  arm.bind(new Skeleton([bone]));
  // Posed after binding, with no world matrices updated: the projection composes the bone's place itself.
  bone.position.x = -2;
  bone.rotation.y = Math.PI / 3;
  const morphGeometry = new PlaneGeometry(1, 1), lift = morphGeometry.getAttribute('position').count;
  morphGeometry.morphAttributes.position = [new Float32BufferAttribute(Array.from({ length: lift }, () => [0, 2, 0]).flat(), 3)];
  morphGeometry.morphTargetsRelative = true;
  const cheek = Object.assign(new Mesh(morphGeometry, material), { name: 'cheek' });
  cheek.morphTargetInfluences = [1];
  const root = Object.assign(new Group(), { name: 'face' });
  root.add(arm, cheek);
  const parts = [{ id: 'arm', material: 'skin' }, { id: 'cheek', material: 'skin' }] as const;
  const project = () => defineSubjectFromThree({
    id: 'posed', root, camera, cellPx: 0.5, materials: [{ id: 'skin', localColor: '#e0b090' }], parts,
    annotations: new Map<Object3D, SubjectThreeAnnotation<'arm' | 'cheek', never>>([[arm, { kind: 'part', part: 'arm' }], [cheek, { kind: 'part', part: 'cheek' }]]),
  });
  const subject = project();
  const centreOf = (id: string) => {
    const visibility = findSubjectPart(subject, id)?.visibility;
    assert.ok(visibility?.kind === 'visible');
    const { x0, x1, y0, y1 } = subjectAreaBox(visibility.geometry);
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  };
  const seen = (point: [number, number, number]) => shotCameraProject(camera, point)!;
  assert.ok(nearPoint(centreOf('arm'), seen([-2, 0, 0])), 'the arm stands where its bone moved it');
  assert.ok(nearPoint(centreOf('cheek'), seen([0, 2, 0])), 'the cheek stands where its morph lifted it');
  const { layout, normals } = subject.surface!, at = subjectSampleAt(layout, seen([-2, 0, 0]));
  assert.ok(Math.abs(normals[3 * at] - Math.sin(Math.PI / 3)) < 0.05, 'the arm\'s normal turned with its bone');
  // Rest positions are the meshes' own, before skin and morph: a point keeps its place on the surface as it moves.
  const restAt = (point: [number, number, number]) => [...subject.surface!.restPosition.subarray(3 * subjectSampleAt(layout, seen(point)), 3 * subjectSampleAt(layout, seen(point)) + 3)];
  const turn = Math.PI / 3;
  for (const [rest, posed] of [[[0.25, 0.25, 0], [-2 + 0.25 * Math.cos(turn), 0.25, -0.25 * Math.sin(turn)]], [[0.2, 0.3, 0], [0.2, 2.3, 0]]] as const) {
    const found = restAt([...posed]);
    assert.ok(found.every((v, k) => Math.abs(v - rest[k]) < 0.03), `seen at ${posed.join(', ')}, at rest ${found.join(', ')}; expected ${rest.join(', ')}`);
  }

  const localX = 0.217, localY = -0.134;
  const armAddress = subject.surface?.projector?.addressAt(seen([-2 + localX * Math.cos(turn), localY, -localX * Math.sin(turn)]));
  assert.ok(armAddress?.part === 'arm');
  assert.ok(Math.abs(armAddress.rest[0] - localX) < 1e-6 && Math.abs(armAddress.rest[1] - localY) < 1e-6);
  bone.rotation.y = Math.PI;
  const reversed = project(), sample = reversed.surface?.projector?.project(armAddress);
  assert.equal(reversed.surface?.projector?.project({ ...armAddress, coordinates: [1, 0.2, 0.3] }), undefined);
  const wanted = seen([-2 - localX, localY, 0]);
  assert.ok(sample && sample.facing < 0);
  assert.ok(Math.hypot(sample.x - wanted.x, sample.y - wanted.y) < 1e-5);
  const referenceDepth = reversed.surface!.depth[subjectSampleAt(reversed.surface!.layout, seen([0, 2, 0]))];
  assert.ok(Math.abs(sample.depth - referenceDepth) < 1e-4);

  const leaves = Object.assign(new InstancedMesh(new PlaneGeometry(1, 1), material, 3), { name: 'leaves' });
  const tree = Object.assign(new Group(), { name: 'tree' });
  tree.add(leaves);
  const result = projectSubjectFromThree({
    id: 'tree', root: tree, camera, cellPx: 1, materials: [{ id: 'leaf', localColor: '#40a040' }], parts: [{ id: 'crown', material: 'leaf' }],
    annotations: new Map<Object3D, SubjectThreeAnnotation<'crown', never>>([[leaves, { kind: 'part', part: 'crown' }]]),
  });
  assert.deepEqual(result.ok ? [] : result.diagnostics.map(({ code, address }) => `${code} ${address}`), ['instanced-mesh tree/leaves']);
});

test('a plane frame maps its face exactly through the perspective, and is unavailable seen from behind', () => {
  const near = shotCameraLookingAt({ frame: { width: 100, height: 100 }, fov: 60, near: 0.1, far: 100 }, { position: [4, 1, 5], target: [0, 0, 0] });
  const frameOn = (turn: number) => {
    const card = new Mesh(new PlaneGeometry(4, 4), new MeshBasicMaterial({ side: DoubleSide }));
    card.rotation.y = turn;
    const root = new Group();
    root.add(card);
    const subject = defineSubjectFromThree({
      id: 'card', root, camera: near, cellPx: 1, annotations: new Map([[card, { kind: 'part', part: 'card' } as const]]),
      materials: [{ id: 'paper', localColor: '#f0ead8' }], parts: [{ id: 'card', material: 'paper' }],
      frames: [{ id: 'front', owner: 'card', from: { kind: 'plane', object: card, origin: [0, 0, 0], xAxis: [2, 0, 0], yAxis: [0, -2, 0] } }],
    });
    return { card, status: subject.frames.values().next().value!.status };
  };
  const { card, status } = frameOn(0.3);
  assert.equal(status.kind, 'available');
  if (status.kind !== 'available') return;
  assert.ok(status.basis.perspective && Math.hypot(status.basis.perspective.x, status.basis.perspective.y) > 0.05, 'a near, turned face is foreshortened');
  card.updateMatrixWorld();
  for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0.3, -0.7]]) {
    const seen = shotCameraProject(near, card.localToWorld(new Vector3(2 * x, -2 * y, 0)))!;
    const mapped = subjectFramePoint(status.basis, { x, y });
    assert.ok(Math.hypot(mapped.x - seen.x, mapped.y - seen.y) < 1e-6, `local (${x}, ${y}) lands where the camera sees it`);
  }
  assert.deepEqual(frameOn(Math.PI).status, { kind: 'unavailable', reason: 'its face is turned away from the camera' });
});
