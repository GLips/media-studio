import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shotCameraLookingAt, shotCameraProject, type ShotPoint } from '#lib/picture/shot-camera/models/shot-camera.ts';
import { matchPictureCamera, pictureGroundToScreen, pictureScreenToGround, type PictureLine } from './camera-match.ts';

// A camera 1.6 m up at (3, 8), turned off the street's axes and tilted down: the picture the marks are read off.
const FRAME = { width: 960, height: 540 };
const TRUE = shotCameraLookingAt({ frame: FRAME, fov: 38, near: 0.1, far: 1000 }, { position: [3, 1.6, 8], target: [-2, 0.4, -12] });
const px = (point: ShotPoint) => { const { x, y } = shotCameraProject(TRUE, point)!; return { x, y }; };
const line = (a: ShotPoint, b: ShotPoint): PictureLine => [px(a), px(b)];

const FORWARD = [line([-2, 0, 0], [-2, 0, -20]), line([4, 0, 2], [4, 0, -15]), line([-2, 3, -1], [-2, 3, -18])];
const ACROSS = [line([-3, 0, -6], [5, 0, -6]), line([-4, 2.5, -14], [6, 2.5, -14])];
const DOOR = { base: px([-1, 0, -9]), top: px([-1, 2.1, -9]), height: 2.1 };

test('marked lines and one known height recover the camera: its lens, its height, and the ground it sees', () => {
  const { camera, height, fit } = matchPictureCamera({ frame: FRAME, forwardLines: FORWARD, acrossLines: ACROSS, references: [DOOR] });
  assert.ok(Math.abs(camera.fov - 38) < 1e-6, `fov ${camera.fov}`);
  assert.ok(Math.abs(height - 1.6) < 1e-6, `height ${height}`);
  assert.ok(fit.lineMissDegrees.forward < 1e-6 && fit.squarenessDegrees < 1e-6 && fit.referenceLeanPx < 1e-6, JSON.stringify(fit));
  // The matched world stands the camera over its origin, so the true world's (3, 8) is the matched (0, 0).
  for (const [x, z] of [[-1, -9], [2, -30], [5, -4]] as const) {
    const placed = pictureGroundToScreen(camera, { x: x - 3, z: z - 8 })!, truth = shotCameraProject(TRUE, [x, 0, z])!;
    assert.ok(Math.hypot(placed.x - truth.x, placed.y - truth.y) < 1e-6 && Math.abs(placed.scale - truth.scale) < 1e-9);
    const back = pictureScreenToGround(camera, truth)!;
    assert.ok(Math.abs(back.x - (x - 3)) < 1e-6 && Math.abs(back.z - (z - 8)) < 1e-6);
  }
  assert.equal(pictureScreenToGround(camera, { x: 480, y: 0 }), null);
});

// A generated picture's camera: level, its uprights parallel, the horizon lifted above the centre by a lens shift.
const LEVEL = shotCameraLookingAt({ frame: FRAME, fov: 38, near: 0.1, far: 1000, shift: { x: 0, y: -90 } }, { position: [3, 1.6, 8], target: [-2, 1.6, -12] });
const levelPx = (point: ShotPoint) => { const { x, y } = shotCameraProject(LEVEL, point)!; return { x, y }; };

test('a level camera with a lens shift, from a given fov, a door on a raised floor, and a stray line reported rather than hidden', () => {
  const levelLine = (a: ShotPoint, b: ShotPoint): PictureLine => [levelPx(a), levelPx(b)];
  const forwardLines = [levelLine([-2, 0, 0], [-2, 0, -20]), levelLine([4, 0, 2], [4, 0, -15]), levelLine([-2, 3, -1], [-2, 3, -18])];
  const porchDoor = { base: levelPx([-1, 0.5, -11]), top: levelPx([-1, 2.6, -11]), height: 2.1, baseHeight: 0.5 };
  const { camera, height } = matchPictureCamera({ frame: FRAME, forwardLines, fov: 38, level: true, references: [porchDoor] });
  assert.ok(Math.abs(height - 1.6) < 1e-6 && Math.abs(camera.shift.y + 90) < 1e-6, `height ${height}, shift ${camera.shift.y}`);
  const placed = pictureGroundToScreen(camera, { x: 2 - 3, z: -25 - 8 })!, truth = shotCameraProject(LEVEL, [2, 0, -25])!;
  assert.ok(Math.hypot(placed.x - truth.x, placed.y - truth.y) < 1e-6, `${placed.x}, ${placed.y} against ${truth.x}, ${truth.y}`);

  const bent: PictureLine = [forwardLines[2][0], { x: forwardLines[2][1].x, y: forwardLines[2][1].y + 25 }];
  const stray = matchPictureCamera({ frame: FRAME, forwardLines: [...forwardLines.slice(0, 2), bent], fov: 38, level: true, references: [porchDoor] });
  assert.ok(stray.fit.lineMissDegrees.forward > 1, `miss ${stray.fit.lineMissDegrees.forward}`);
});
