import assert from 'node:assert/strict';
import { test } from 'node:test';
import { columnDiscCells, columnFieldPoint, columnNoise, type ColumnFieldSpec } from './column-field.ts';
import { by, performance } from '#lib/platform/tuning/models/move.ts';
import { fieldPulse } from './glyph-field.ts';
import { shotCameraProject } from '#lib/picture/shot-camera/models/shot-camera.ts';
import { columnBallAt, columnFieldCameraAt, topDownPose } from './column-field-motion.ts';

const FRAME = { width: 1920, height: 1080 };

// The reference's section: tiles rising into churning columns while the camera cranes down from overhead, and a ball
// landing on three of them.
const spec: ColumnFieldSpec = {
  cells: columnDiscCells({ radius: 12, color: () => '#e8e6dd' }),
  height: columnNoise({ seed: 7 }),
  rise: { at: 0.2, duration: 0.25 },
  camera: {
    from: topDownPose({ pitch: 101.25, height: 0.12, frame: FRAME }),
    crane: { at: 0.1, duration: 0.567, to: { target: [0.6, 1.6, 0.4], distance: 15, elevation: 37, azimuth: -30, fov: 27 } },
  },
  ball: { contacts: [{ at: 0.47, cell: [-1, 0] }, { at: 0.94, cell: [1, 1] }, { at: 1.41, cell: [3, 1] }], contact: 0.066 },
};

test('looks straight down on the tiles at the 2D grid pitch it cuts from', () => {
  const { camera } = columnFieldCameraAt(spec, 0, FRAME);
  for (const [i, j] of [[0, 0], [1, 0], [-3, 2], [5, -4]] as const) {
    const at = shotCameraProject(camera, columnFieldPoint(spec, 0, [i, j]))!;
    assert.ok(Math.abs(at.x - (FRAME.width / 2 + 101.25 * i)) < 1e-6 && Math.abs(at.y - (FRAME.height / 2 + 101.25 * j)) < 1e-6, `tile ${i},${j} sits on the grid`);
  }
});

test('lands on each column top as it stands on the beat, and meets and leaves it without a jump', () => {
  for (const { at, cell } of spec.ball!.contacts) {
    const landed = columnBallAt(spec, at)!;
    assert.ok(Math.abs(landed.position.y - landed.radius - columnFieldPoint(spec, at, cell)[1]) < 1e-9, `rests on ${cell} at ${at}`);
    for (const edge of [at, at + spec.ball!.contact!]) {
      const before = columnBallAt(spec, edge - 1e-7)!.position, after = columnBallAt(spec, edge + 1e-7)!.position;
      assert.ok(before.distanceTo(after) < 1e-4, `no jump at ${edge} s`);
    }
  }
});

test('a beat zoom holds across the shutter while an accelerating pan moves through the exposures', () => {
  const from = { target: [0, 0, 0], distance: 15, elevation: 37, azimuth: -30, fov: 27 } as const;
  // At 60 fps the exit doubles its pan rate every .02 s. The shot cuts after six doublings.
  const pan = [{ at: 1, duration: 0.12, to: by(30 * 0.02 * 63 / Math.LN2), ease: (u: number) => (2 ** (6 * u) - 1) / 63 }];
  const hit = performance(1, fieldPulse(1, 0.019, 0.025, 1));
  const secondHit = performance(1, fieldPulse(1.05, 0.0067, 0.025, 1));
  // The screen x of the same column at the opening, middle and close of a half-frame shutter,
  // measured before moving the reference's two beat punches and exit pan into the recipe.
  const reference = [
    [59, [1091.63828786, 1091.63828786, 1091.63828786]],
    [60, [1094.13941533, 1094.13941533, 1089.58831182]],
    [62, [1041.83229101, 1029.51730988, 1015.29281242]],
    [63, [979.96765479, 957.94877407, 932.50866442]],
    [66, [312.65775081, 180.13965248, 22.37882096]],
  ] as const;
  for (const [frame, expected] of reference) {
    const t = frame / 60;
    const camera = { from, crane: { at: 0, duration: 0, to: from }, zoom: hit(t) * secondHit(t), pan };
    for (const [index, offset] of [-0.25, 0, 0.25].entries()) {
      const exposure = columnFieldCameraAt({ cells: [], camera }, t + offset / 60, FRAME);
      const x = shotCameraProject(exposure.camera, [1, 1, 0])!.x;
      assert.ok(Math.abs(x - expected[index]) < 1e-7, `frame ${frame} exposure ${index} at ${x}`);
    }
  }
});
