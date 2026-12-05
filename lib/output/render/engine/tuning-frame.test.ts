import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { STUDIO_PROJECTS_DIR } from '#lib/platform/project/engine/studio-project.ts';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { drawTuningFrame } from './tuning-frame.ts';

test('a checked frame worker releases its interactive lease when composition selection fails', () => withStudioTemp('tuning-frame-lease', async dir => {
  const before = process.env.STUDIO_GPU_LEASE_DIR, parent = process.env.STUDIO_GPU_LEASE_TICKET;
  process.env.STUDIO_GPU_LEASE_DIR = dir;
  delete process.env.STUDIO_GPU_LEASE_TICKET;
  let held = false;
  try {
    await assert.rejects(drawTuningFrame(join(STUDIO_PROJECTS_DIR, 'fixture'), {
      round: { project: 'fixture', epoch: 'test', subject: { kind: 'video', composition: 'another-project' } }, values: {}, frame: 0,
    }, () => { held = true; }), /does not belong to fixture/);
    assert.equal(held, true);
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    if (before === undefined) delete process.env.STUDIO_GPU_LEASE_DIR;
    else process.env.STUDIO_GPU_LEASE_DIR = before;
    if (parent !== undefined) process.env.STUDIO_GPU_LEASE_TICKET = parent;
  }
}));
