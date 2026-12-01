import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatReviewPlanStaleMarkdown, formatReviewThreadsMarkdown } from './review-markdown.ts';
import type { PlacedReviewThread } from './review-placement.ts';
import type { ReviewThreadKind, ReviewThreadState } from './review-threads.ts';

const writtenOn = { path: 'out/video.mp4', hash: 'a1b2c3d4e5' };
const thread = (id: number, kind: ReviewThreadKind, state: ReviewThreadState, text: string): PlacedReviewThread => ({
  id, kind, state, rev: id, entries: [{ author: 'reviewer', text, at: '2026-10-11T12:00:00Z', rev: id }],
  anchor: { on: 'video', writtenOn, frame: id * 30, point: { x: 0.5, y: 0.5 }, image: `review/frames/${id}.jpg` },
  placement: { frame: id * 30, shifted: false },
});

test('the markdown keeps a note\'s paragraphs, lists open and reopened notes by default, and always lists keeps, each fix with its scene and the render that hands it over', () => {
  const markdown = formatReviewThreadsMarkdown([
    thread(1, 'fix', 'open', 'The second strike lands soft.\n\nGive it the ease the first one has.'),
    thread(2, 'fix', 'resolved', 'whip is late'),
    thread(3, 'fix', 'addressed', 'logo too small'),
    thread(4, 'keep', 'open', 'the end card holds two seconds'),
    thread(5, 'question', 'reopened', 'why the cut here?'),
  ], {
    project: 'zz-review-sandbox', renderPath: 'out/video.mp4', renderHash: 'a1b2c3d4e5', renderName: 'out/video.mp4 r14', fps: 30, size: { w: 1920, h: 1080 },
    sceneSources: { ink: 'bars/04-ink.tsx' }, tracked: true,
    // #1 at f30 is in the crossfade from intro into ink: it's ink's, the scene being cut to.
    sources: { fps: 30, frameSize: { w: 1920, h: 1080 }, scenes: [{ id: 'intro', from: 0, to: 36 }, { id: 'ink', from: 24, to: 312 }] },
  });
  assert.match(markdown, /The second strike lands soft\.\n\nGive it the ease the first one has\./);
  assert.deepEqual([...markdown.matchAll(/^### #(\d+)/gm)].map((m) => Number(m[1])), [1, 5, 4]);
  assert.match(markdown, /## Keep\n\n### #4 keep/);
  assert.match(markdown, /frame: work\/projects\/zz-review-sandbox\/review\/frames\/1\.jpg/);
  assert.match(markdown, /look: {2}studio look zz-review-sandbox --video out\/video\.mp4 --frames 27:33 --crop 760,390,400,300/);
  assert.match(markdown, /scene: ink \(bars\/04-ink\.tsx\) · f24–f311 on out\/video\.mp4 r14/);
  assert.match(markdown, /fix: {3}studio render zz-review-sandbox --scene ink, commit, then studio review reply zz-review-sandbox 1 "<what changed>" --addressed --commit HEAD --render out\/wip\/slices\/scene-ink\.mp4/);
  // A question has nothing to render.
  assert.doesNotMatch(markdown, /reply zz-review-sandbox 5/);
});

test('a note written on a slice laid into the cut is looked at on the slice, at its own frames, and isn\'t called moved', () => {
  const slice = { path: 'out/wip/slices/scene-ink.mp4', hash: 'b2c3d4e5f6' };
  const note: PlacedReviewThread = { ...thread(1, 'fix', 'open', 'still soft'), anchor: { on: 'video', writtenOn: slice, frame: 12 }, placement: { frame: 72, shifted: false } };
  const markdown = formatReviewThreadsMarkdown([note], {
    project: 'zz-review-sandbox', renderPath: 'out/video.mp4', renderHash: 'a1b2c3d4e5', fps: 30, size: { w: 1920, h: 1080 }, splices: [{ hash: slice.hash }],
  });
  assert.match(markdown, /look: {2}studio look zz-review-sandbox --video out\/wip\/slices\/scene-ink\.mp4 --frames 9:15/);
  assert.match(markdown, /written on out\/wip\/slices\/scene-ink\.mp4 `b2c3d4e5f6` at f12, laid into this render/);
});

test('a note on another still is read in that still\'s own pixels, never the render\'s', () => {
  const still: PlacedReviewThread = {
    id: 9, kind: 'fix', state: 'open', rev: 9, entries: [{ author: 'reviewer', text: 'crop tighter', at: '2026-10-11T12:00:00Z', rev: 9 }],
    anchor: { on: 'still', writtenOn: { path: 'out/stills/bar4.png', hash: 'f00d' }, point: { x: 0.5, y: 0.25 } },
    placement: { shifted: false },
  };
  const markdown = formatReviewThreadsMarkdown([still], {
    project: 'zz-review-sandbox', renderPath: 'out/video.mp4', renderHash: 'a1b2c3d4e5', fps: 30, size: { w: 1920, h: 1080 },
    stills: { 'out/stills/bar4.png': { hash: 'f00d', size: { w: 1280, h: 1600 } } },
  });
  assert.match(markdown, /point \(640, 400\) px of 1280×1600/);
  assert.doesNotMatch(markdown, /unplaced|written on/);
});

test('a note on a playing decision candidate says the time it was heard at', () => {
  const heard: PlacedReviewThread = {
    id: 12, kind: 'fix', state: 'open', rev: 12, entries: [{ author: 'reviewer', text: 'the drop is late', at: '2026-10-11T12:00:00Z', rev: 12 }],
    anchor: { on: 'decision', decision: 7, candidate: 'b', at: 12.04 },
    placement: { shifted: false },
  };
  const markdown = formatReviewThreadsMarkdown([heard], { project: 'zz-review-sandbox', renderPath: 'out/video.mp4', renderHash: 'a1b2c3d4e5', fps: 30, size: { w: 1920, h: 1080 } });
  assert.match(markdown, /### #12 fix · open — decision #7, candidate b at 0:12\.04/);
});

test('a plan note names its scene, line, quote and nearest cue, and needs no render', () => {
  const note: PlacedReviewThread = {
    id: 3, kind: 'fix', state: 'open', rev: 3, entries: [{ author: 'reviewer', text: 'say which ones', at: '2026-10-16T12:00:00Z', rev: 3 }],
    anchor: { on: 'plan', scene: 'plate', field: 'line', line: 'verdict', text: 'FODMAPs' },
    placement: { shifted: false, plan: { frame: 75, words: [4, 4], cue: { name: 'underline', frames: 2 } } },
  };
  const markdown = formatReviewThreadsMarkdown([note], { project: 'zz-review-sandbox', fps: 30, size: null });
  assert.match(markdown, /nothing rendered yet/);
  assert.match(markdown, /### #3 fix · open — plan · plate · line verdict · ‘FODMAPs’ · underline \+2f\nplan: {2}f75 on the plan's clock/);
});

test('a plan note on a reworded line prints its line then and now, word-diffed, and stale scenes follow with theirs', () => {
  const was = "You'll see which FODMAPs are in it.", now = "You'll see which ingredients are in it.";
  const fixed: PlacedReviewThread = {
    id: 4, kind: 'fix', state: 'addressed', rev: 5, entries: [{ author: 'reviewer', text: 'plainer word', at: '2026-10-16T12:00:00Z', rev: 4 }],
    anchor: { on: 'plan', scene: 'plate', field: 'line', line: 'verdict', text: 'FODMAPs', was },
    placement: { shifted: false, plan: { frame: 60, words: null, changed: { was, now } } },
  };
  const markdown = formatReviewThreadsMarkdown([fixed], { project: 'zz-review-sandbox', fps: 30, size: null, states: ['addressed'] });
  assert.match(markdown, /was: {3}You'll see which FODMAPs are in it\.\nnow: {3}You'll see which \[-FODMAPs-\] \{\+ingredients\+\} are in it\./);
  const stale = formatReviewPlanStaleMarkdown([{ scene: 'close', changes: [{ key: 'motion', was: 'It fades in', now: 'It slides up' }] }]);
  assert.match(stale, /### close · changed since signed off\nmotion:\nwas: {3}It fades in\nnow: {3}It \[-fades in-\] \{\+slides up\+\}/);
});

test('a note\'s strokes are listed in pixels of the render, numbered in drawing order, so an arrow\'s direction is read exactly', () => {
  const note: PlacedReviewThread = {
    ...thread(1, 'fix', 'open', 'arm bends like this'),
    anchor: {
      on: 'video', writtenOn, frame: 30,
      marks: [{ kind: 'arrow', from: { x: 0.25, y: 0.5 }, to: { x: 0.5, y: 0.25 } }, { kind: 'ellipse', c: { x: 0.5, y: 0.5 }, rx: 0.1, ry: 0.1 }],
    },
  };
  const markdown = formatReviewThreadsMarkdown([note], { project: 'zz-review-sandbox', renderPath: 'out/video.mp4', renderHash: 'a1b2c3d4e5', fps: 30, size: { w: 1920, h: 1080 } });
  assert.match(markdown, /drawn: 1 arrow \(480, 540\) → \(960, 270\) · 2 circle at \(960, 540\), 384×216 px of 1920×1080/);
});
