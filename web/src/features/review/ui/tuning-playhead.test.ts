import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextPlayhead, pausedPlayhead } from './tuning-playhead.ts';

const clock = { origin: 10, time: 100, rate: 2 };
const loop = { from: 10, end: 79 };

test('a loop wrap already queued when a drag starts cannot pull the playhead back, even after release', () => {
  const started = nextPlayhead(pausedPlayhead(10), { kind: 'position', frame: 78, run: clock });
  let head = nextPlayhead(started, { kind: 'grab', frame: 78 });
  for (const frame of [80, 83, 100, 155, 151]) {
    head = nextPlayhead(head, { kind: 'drag', frame });
    head = nextPlayhead(head, { kind: 'tick', clock, frame: 10 });
    assert.equal(head.frame, frame);
    assert.equal(head.locatedAt, 10);
  }
  const parked = nextPlayhead(head, { kind: 'release', frame: 151, loop, time: 200 });
  assert.deepEqual(parked, pausedPlayhead(151));
  assert.equal(nextPlayhead(parked, { kind: 'finish', clock, frame: 79 }), parked);
});

test('release resumes the original shuttle from the exact pointer frame inside the marks or without a loop', () => {
  const started = nextPlayhead(pausedPlayhead(10), { kind: 'position', frame: 78, run: clock });
  for (const [marks, frame] of [[loop, 24], [undefined, 124]] as const) {
    const grabbed = nextPlayhead(started, { kind: 'grab', frame: 77 });
    const resumed = nextPlayhead(grabbed, { kind: 'release', frame, loop: marks, time: 300 });
    assert.equal(resumed.mode, 'playing');
    assert.equal(resumed.frame, frame);
    assert.deepEqual(resumed.run, { origin: frame, rate: 2, time: 300 });
    assert.equal(nextPlayhead(resumed, { kind: 'tick', clock, frame: 10 }), resumed);
    assert.equal(nextPlayhead(resumed, { kind: 'finish', clock, frame: 79 }), resumed);
    assert.equal(nextPlayhead(resumed, { kind: 'tick', clock: resumed.run, frame: frame + 2 }).frame, frame + 2);
  }
});

test('a paused drag stays paused with or without a loop and cancellation restores the position', () => {
  const paused = pausedPlayhead(17);
  const grabbed = nextPlayhead(paused, { kind: 'grab', frame: 155 });
  const dragged = nextPlayhead(grabbed, { kind: 'drag', frame: 143 });
  assert.equal(nextPlayhead(dragged, { kind: 'cancel', time: 300 }), paused);
  for (const marks of [loop, undefined]) {
    assert.deepEqual(nextPlayhead(dragged, { kind: 'release', frame: 143, loop: marks, time: 350 }), pausedPlayhead(143));
  }
});

test('cancelling a playing drag restores its direction, audition and frame on a fresh clock', () => {
  const reverse = { ...clock, rate: -2, join: { from: 10, end: 70, park: 12, loop: true } };
  const running = nextPlayhead(pausedPlayhead(10), { kind: 'position', frame: 50, run: reverse });
  const grabbed = nextPlayhead(running, { kind: 'grab', frame: 70 });
  const back = nextPlayhead(grabbed, { kind: 'cancel', time: 375 });
  assert.equal(back.mode, 'playing');
  assert.deepEqual(back.run, { ...reverse, origin: 50, time: 375 });
  assert.equal(nextPlayhead(back, { kind: 'tick', clock: reverse, frame: 8 }), back);
});
