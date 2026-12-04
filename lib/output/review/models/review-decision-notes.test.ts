import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatReviewDecisionsMarkdown } from './review-decision-markdown.ts';
import { formatReviewWatchEvent, reviewWatchActsOf } from './review-watch-events.ts';
import type { ReviewDecision, ReviewThread } from './review-threads.ts';

const signedOff: ReviewDecision = {
  id: 'qz9shw', topic: 'glass', question: 'Which card?', choose: 'one', state: 'decided', at: '2026-12-03T19:00:00Z',
  candidates: [
    { key: 'a', label: 'Old', text: 'old', meta: {} },
    { key: 'b', label: 'New', text: 'new', meta: {}, verdict: 'pick' },
  ],
  decided: { picks: ['b'], at: '2026-12-04T05:00:00Z' },
};
const note = (id: string, state: ReviewThread['state']): ReviewThread => ({
  id, kind: 'fix', state, anchor: { on: 'decision', decision: 'qz9shw', candidate: 'b', at: 2.62 },
  entries: [{ author: 'reviewer', text: 'the cap loses its cord', at: '2026-12-04T04:00:00Z' }],
});
const threads = [note('zrmhc9', 'open'), note('done01', 'resolved')];

test('a signed-off decision prints its open notes, and says the sign-off has them', () => {
  const markdown = formatReviewDecisionsMarkdown('demo', [signedOff], threads);
  assert.match(markdown, /signed off with 1 open note: picks b/);
  assert.match(markdown, /open note #zrmhc9\*\* fix · open · on b at 0:02\.62/);
  assert.match(markdown, /> the cap loses its cord/);
  assert.doesNotMatch(markdown, /done01/);
});

test("a watch's sign-off event carries the decision's open notes", () => {
  const [act] = reviewWatchActsOf({ threads: [], decisions: [signedOff], signoffs: [] });
  const withNote = reviewWatchActsOf({ threads, decisions: [signedOff], signoffs: [] }).find((a) => a.decision);
  assert.equal(act?.event.kind === 'decided' && act.event.openNotes.length, 0);
  assert.ok(withNote);
  assert.match(formatReviewWatchEvent('demo', withNote.event), /decision signed off with 1 open note · picks b .* open note #zrmhc9 \(decision #qz9shw · b\) "the cap loses its cord"/);
});
