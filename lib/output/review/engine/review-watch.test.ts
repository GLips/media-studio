import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import type { ReviewAuthor } from '../models/review-threads.ts';
import { formatReviewWatchEvent } from '../models/review-watch-events.ts';
import { applyReviewOps, newReviewId } from './review-file.ts';
import { waitForReviewChange } from './review-watch.ts';

/** A temp project as main's own, so nothing is kept elsewhere. */
const mainAt = (dir: string) => ({ checkout: 'main', project: basename(dir), dir });


const note = (projectDir: string, author: ReviewAuthor, text: string) => {
  const id = newReviewId();
  applyReviewOps(mainAt(projectDir), [{ op: 'thread.add', id, kind: 'fix', anchor: { on: 'project' }, text }], author);
  return id;
};

// Scaled down from the CLI's 3 s settle so the test runs in a couple of seconds; the shape is the same.
const SETTLE_MS = 900;

test("a watch sleeps through the agent's own writes and wakes once for a burst of reviewer notes, then not again for them", async () => {
  await withStudioTemp('review-watch', async (projectDir) => {
    const watching = waitForReviewChange({ projectDir, name: 'agent', settleMs: SETTLE_MS });
    note(projectDir, 'agent', 'which logo, the outline or the fill?');
    await sleep(300);
    note(projectDir, 'reviewer', 'the second strike lands soft');
    await sleep(300);
    const second = Date.now();
    note(projectDir, 'reviewer', 'hold the end card a beat longer');

    const woke = await watching;
    assert.ok(!('timeout' in woke));
    assert.deepEqual(woke.changed.map((t) => t.entries[0].text), ['the second strike lands soft', 'hold the end card a beat longer']);
    assert.ok(Date.now() - second >= SETTLE_MS);

    assert.deepEqual(await waitForReviewChange({ projectDir, name: 'agent', settleMs: SETTLE_MS, timeoutMs: 500 }), { timeout: true });
  });
});

test('followed watches report each reviewer act once, across rounds, and a note a merge brings in however old', async () => {
  await withStudioTemp('review-watch-follow', async (projectDir) => {
    const round = async () => {
      const woke = await waitForReviewChange({ projectDir, name: 'agent', settleMs: 50 });
      assert.ok(!('timeout' in woke));
      return woke.acts.map(({ event }) => formatReviewWatchEvent('demo', event).split(' · ').slice(0, 2).join(' · '));
    };
    // A branch's note, written before the first round, that git merges in after it.
    const branch = withStudioTemp('review-watch-branch', (branchDir) => {
      const id = note(branchDir, 'reviewer', 'the logo is cut off');
      return { id, text: readFileSync(join(branchDir, 'review', 'threads', `${id}.json`), 'utf8') };
    });
    // Acts are ordered by when they happened, to the millisecond, ties by random id: each write waits a tick so the
    // order asserted is the order written.
    const soft = note(projectDir, 'reviewer', 'the second strike lands soft');
    await sleep(2);
    const card = note(projectDir, 'reviewer', 'hold the end card');
    assert.deepEqual(await round(), [`#${soft} note · open`, `#${card} note · open`]);

    writeFileSync(join(projectDir, 'review', 'threads', `${branch.id}.json`), branch.text);
    applyReviewOps(mainAt(projectDir), [{ op: 'thread.reply', id: soft, text: 'harder now', transition: 'addressed' }], 'agent');
    applyReviewOps(mainAt(projectDir), [{ op: 'thread.reply', id: soft, text: 'still soft' }], 'reviewer');
    await sleep(2);
    applyReviewOps(mainAt(projectDir), [{ op: 'thread.reply', id: card, text: '', transition: 'resolved' }], 'reviewer');
    assert.deepEqual(await round(), [`#${branch.id} note · open`, `#${soft} reopen · reopened`, `#${card} resolve · resolved`]);
  });
});

test('watchers under different names each get every act, whichever saw it first', async () => {
  await withStudioTemp('review-watch-parallel', async (projectDir) => {
    const pick = (name: string) => waitForReviewChange({ projectDir, name, settleMs: 50 })
      .then((woke) => ('timeout' in woke ? [] : woke.changed.map((t) => t.entries[0].text)));
    const oil = pick('oil'), feltTip = pick('felt-tip');
    note(projectDir, 'reviewer', 'full boil');
    assert.deepEqual(await Promise.all([oil, feltTip]), [['full boil'], ['full boil']]);
    // A watcher that starts after another delivered the act still gets it; a rerun under a used name doesn't.
    assert.deepEqual(await pick('stained-glass'), ['full boil']);
    assert.deepEqual(await waitForReviewChange({ projectDir, name: 'oil', settleMs: 50, timeoutMs: 300 }), { timeout: true });
  });
});
