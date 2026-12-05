import assert from 'node:assert/strict';
import { test } from 'node:test';
import { musicReelTuningRound } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
import type { TuningReview, TuningWrite } from '#lib/platform/tuning/models/tuning.ts';
import { TuningWrites } from './tuning-writes.ts';

const initial = musicReelTuningRound;
const unused = () => Promise.reject(new Error('Unused frame API'));
function backend(write: TuningReview['write']): TuningReview {
  return { read: () => Promise.resolve(initial), write, requestFrame: unused, frameJob: unused };
}

test('a failed release retries the identical operation before applying queued edits to the acknowledged revision', async () => {
  const ops: TuningWrite[] = [];
  const review = backend((op) => {
    ops.push({ ...op });
    if (ops.length === 1) return Promise.reject(new Error('Connection interrupted'));
    return Promise.resolve({ result: 'saved', view: { ...initial, current: { ...initial.current, revision: op.expectedRevision + 1 } } });
  });
  const writes = new TuningWrites(review, initial);
  const first = writes.write({ kind: 'land', values: initial.current.values });
  await Promise.resolve();
  assert.equal(writes.snapshot().status, 'failed');
  const second = writes.write({ kind: 'keep', take: initial.original });
  writes.retry();
  await Promise.all([first, second]);
  assert.deepEqual(
    ops.map((op) => op.expectedRevision),
    [0, 0, 1],
  );
  assert.equal(ops[0].operationId, ops[1].operationId);
  assert.equal(writes.snapshot().view.current.revision, 2);
});

test('a conflicting release rejects queued work and exposes the competing landing', async () => {
  const latest = { ...initial, current: { ...initial.current, revision: 9 } };
  const writes = new TuningWrites(
    backend(() => Promise.resolve({ result: 'conflict', view: latest })),
    initial,
  );
  const edit = { kind: 'land' as const, values: initial.current.values };
  const result = await Promise.allSettled([writes.write(edit), writes.write(edit)]);
  assert.deepEqual(
    result.map((r) => r.status),
    ['rejected', 'rejected'],
  );
  assert.equal(writes.snapshot().view, latest);
});

test('a source edit during a landing keeps values compatible with the mounted controls', async () => {
  const otherRound = { ...initial.current.round, epoch: 'next-source' };
  const latest = { ...initial, current: { round: otherRound, values: { replacement: 0 }, revision: 0 } };
  const writes = new TuningWrites(backend(() => Promise.resolve({ result: 'conflict', view: latest })), initial);
  await assert.rejects(writes.write({ kind: 'land', values: initial.current.values }), /Reload/);
  assert.equal(writes.snapshot().view, initial);
});
