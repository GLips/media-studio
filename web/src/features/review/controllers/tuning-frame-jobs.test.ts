import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { TuningFrameRequest } from '#lib/platform/tuning/models/tuning.ts';
import { createTuningFrameJobs } from './tuning-frame-jobs.server.ts';

const project = '/checkout/work/projects/reel';
const input: TuningFrameRequest = { round: { project: 'reel', epoch: 'first', subject: { kind: 'video', composition: 'reel' } },
  frame: 5, values: { size: 1, ease: { x1: 0, y1: 1 } } };
const png = Buffer.from('one readback');

test('concurrent identical frames share a draw and a completed image, independent of field order', async () => {
  const jobs = createTuningFrameJobs();
  jobs.setGeneration(project, 'first');
  let complete!: (bytes: Buffer) => void;
  const readback = new Promise<Buffer>(resolve => { complete = resolve; });
  let draws = 0;
  const draw = async (_dir: string, _input: TuningFrameRequest, drawing: () => void) => { draws++; drawing(); return readback; };
  const first = jobs.requestFrame(project, input, draw);
  const next = jobs.requestFrame(project, { ...input, values: { ease: { y1: 1, x1: 0 }, size: 1 } }, draw);
  assert.equal(first.state, 'queued');
  assert.equal(next.state, 'drawing');
  assert.equal(next.id, first.id);
  complete(png);
  await setImmediate();
  const hit = jobs.requestFrame(project, input, draw);
  assert.equal(hit.state, 'ready');
  assert.equal(hit.id, first.id);
  assert.equal(hit.imageUrl, 'data:image/png;base64,' + png.toString('base64'));
  assert.equal(draws, 1);
});

test('late readback and stale requests cannot replace a new source generation', async () => {
  const jobs = createTuningFrameJobs();
  jobs.setGeneration(project, 'first');
  let complete!: (bytes: Buffer) => void;
  const readback = new Promise<Buffer>(resolve => { complete = resolve; });
  let cancelled = false;
  const old = jobs.requestFrame(project, input, (_project, _input, _drawing, signal) => {
    signal.addEventListener('abort', () => { cancelled = true; });
    return readback;
  });
  jobs.setGeneration(project, 'second');
  assert.equal(cancelled, true);
  assert.throws(() => jobs.requestFrame(project, input, () => readback), /Source or media/);
  const current = jobs.requestFrame(project, { ...input, round: { ...input.round, epoch: 'second' } }, async () => png);
  complete(Buffer.from('expired'));
  await setImmediate();
  assert.equal(jobs.frameJob(old.id).state, 'failed');
  assert.equal(jobs.frameJob(current.id).state, 'ready');
});

test('unobserved dependencies bypass reuse, failures permit retry, and completed bytes have bounded retention', async () => {
  const jobs = createTuningFrameJobs({ maxBytes: 45 });
  const failed = jobs.requestFrame(project, input, async () => { throw new Error('readback stopped'); });
  await setImmediate();
  assert.deepEqual(jobs.frameJob(failed.id), { ...failed, state: 'failed', reason: 'readback stopped' });
  const first = jobs.requestFrame(project, input, async () => png);
  const next = jobs.requestFrame(project, input, async () => png);
  await setImmediate();
  assert.notEqual(first.id, next.id);
  assert.throws(() => jobs.frameJob(first.id), /expired/);
  assert.equal(jobs.frameJob(next.id).state, 'ready');
});

test('reopening a round finds its last completed proof even after browsing an older job', async () => {
  const jobs = createTuningFrameJobs();
  jobs.setGeneration(project, input.round.epoch);
  const first = jobs.requestFrame(project, input, async () => png);
  await setImmediate();
  jobs.requestFrame(project, { ...input, frame: 9 }, async () => png);
  await setImmediate();
  jobs.frameJob(first.id);
  assert.equal(jobs.lastChecked(project, input.round)?.frame, 9);
  assert.equal(jobs.lastChecked(project, { ...input.round, subject: { kind: 'video', composition: 'other' } }), null);
  jobs.setGeneration(project, 'new');
  assert.equal(jobs.lastChecked(project, input.round), null);
});
