import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { releaseStudioLockFile, tryStudioLockFile } from '#lib/platform/files/engine/studio-lock-file.ts';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { applyReviewOps, newReviewId, readReviewFile } from './review-file.ts';
import { withReviewStoreLock } from './review-store.ts';

/** A temp project as main's own, so nothing is kept elsewhere. */
const mainAt = (dir: string) => ({ checkout: 'main', project: basename(dir), dir });


// Each writer is a thread of its own, as the page's server and the CLI are processes of their own: the lock, not the
// event loop, is what keeps them apart.
const WRITER = `
const { workerData, parentPort } = require('node:worker_threads');
import(workerData.module).then(({ applyReviewOps }) => {
  const { id, text, author } = workerData;
  const applied = applyReviewOps({ checkout: 'main', project: 'p', dir: workerData.projectDir }, [{ op: 'thread.add', id, kind: 'fix', anchor: { on: 'project' }, text }], author);
  parentPort.postMessage(applied.changed);
});
`;

function writeInWorker(projectDir: string, author: 'reviewer' | 'agent', text: string): Promise<string[]> {
  const workerData = { module: import.meta.resolve('./review-file.ts'), projectDir, author, text, id: newReviewId() };
  const worker = new Worker(WRITER, { eval: true, workerData });
  return new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
  });
}

test('twenty writers at once, reviewer and agent, each land their note in a file of its own', async () => {
  await withStudioTemp('review-file', async (projectDir) => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => writeInWorker(projectDir, i % 2 ? 'agent' : 'reviewer', `note ${i}`)));

    const file = readReviewFile(projectDir);
    assert.deepEqual(file.threads.map((t) => t.entries[0].text).toSorted(), Array.from({ length: 20 }, (_, i) => `note ${i}`).toSorted());
    assert.equal(readdirSync(join(projectDir, 'review', 'threads')).length, 20);
  });
});

test('the lock timeout follows each acquisition, including two by the same process', t => withStudioTemp('review-lock', dir => {
  const path = join(dir, 'review');
  function acquire() {
    const tried = tryStudioLockFile(path + '.lock');
    assert.ok('held' in tried);
    return tried.held;
  }
  let hold = acquire(), elapsed = 0;
  t.mock.method(Date, 'now', () => elapsed);
  t.mock.method(Atomics, 'wait', () => {
    elapsed += 750;
    if (elapsed === 1500 || elapsed === 3000) releaseStudioLockFile(hold);
    if (elapsed === 1500) hold = acquire();
    return 'timed-out';
  });
  assert.equal(withReviewStoreLock(path, () => 'written'), 'written');
  hold = acquire();
  assert.throws(() => withReviewStoreLock(path, () => assert.fail('lock still held')), /locked by process/);
  releaseStudioLockFile(hold);
}));

test('a batch a writer died midway through reads as whole, and the next writer finishes it', () => {
  withStudioTemp('review-file-journal', (projectDir) => {
    const [a, b] = [newReviewId(), newReviewId()];
    for (const id of [a, b]) applyReviewOps(mainAt(projectDir), [{ op: 'thread.add', id, kind: 'fix', anchor: { on: 'project' }, text: id }], 'reviewer');
    for (const id of [a, b]) applyReviewOps(mainAt(projectDir), [{ op: 'thread.reply', id, text: 'done', transition: 'addressed' }], 'agent');
    const before = readReviewFile(projectDir);

    // The writer resolving both wrote its journal and a's file, then died before b's.
    const resolved = (id: string) => `${JSON.stringify({ ...before.threads.find((t) => t.id === id), state: 'resolved' }, null, 2)}\n`;
    writeFileSync(join(projectDir, 'review', '.journal.json'), JSON.stringify({ writes: [{ path: `threads/${a}.json`, text: resolved(a) }, { path: `threads/${b}.json`, text: resolved(b) }], deletes: [] }));
    writeFileSync(join(projectDir, 'review', 'threads', `${a}.json`), resolved(a));

    assert.deepEqual(readReviewFile(projectDir).threads.map((t) => t.state), ['resolved', 'resolved']);
    applyReviewOps(mainAt(projectDir), [{ op: 'thread.add', id: newReviewId(), kind: 'fix', anchor: { on: 'project' }, text: 'next' }], 'reviewer');
    assert.ok(!existsSync(join(projectDir, 'review', '.journal.json')));
    assert.deepEqual(readReviewFile(projectDir).threads.map((t) => t.state).toSorted(), ['open', 'resolved', 'resolved']);
  });
});
