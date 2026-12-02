import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { applyReviewOps, convertOneFileReview, newReviewId, readReviewFile, ReviewFormatOutdated } from './review-file.ts';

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

test('a one-file review converts to records once, keeping its numbers, and is refused beside records already there', () => {
  withStudioTemp('review-file-convert', (projectDir) => {
    const oneFile = join(projectDir, 'review', 'review.json');
    const at = '2026-11-20T10:00:00Z', entry = { author: 'reviewer', text: 'which bed?', at, rev: 3 };
    const old = {
      version: 1, revision: 4, nextId: 3,
      threads: [{ id: 2, kind: 'question', state: 'open', rev: 3, anchor: { on: 'decision', decision: 1 }, entries: [entry] }],
      decisions: [{ id: 1, topic: 'bed', question: '?', choose: 'one', state: 'open', rev: 2, at, candidates: [] }],
      signoffs: [], planHandover: { at },
    };
    mkdirSync(join(projectDir, 'review'), { recursive: true });
    writeFileSync(oneFile, JSON.stringify(old));
    assert.throws(() => readReviewFile(projectDir), ReviewFormatOutdated);

    assert.equal(convertOneFileReview(projectDir), 'converted');
    const review = readReviewFile(projectDir);
    assert.deepEqual(review.threads.map((t) => [t.id, t.anchor, 'rev' in t.entries[0]]), [['2', { on: 'decision', decision: '1' }, false]]);
    assert.deepEqual([review.decisions[0].id, review.planHandover], ['1', { at }]);
    assert.equal(convertOneFileReview(projectDir), 'none');

    // A branch merge brought the one-file review back beside the records: neither is chosen for the reviewer.
    writeFileSync(oneFile, JSON.stringify(old));
    assert.throws(() => convertOneFileReview(projectDir), ReviewFormatOutdated);
  });
});
