import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStageFrameCache } from './three-stage-frame-cache.ts';

test('rehearsals replay completed frames, reuse the oldest slot, and release it when the candidate changes', () => {
  const events: string[] = [];
  let slots = 0;
  const cache = createStageFrameCache(64 * 1024 * 1024, {
    allocate() {
      const id = ++slots;
      return {id, destroy: () => events.push('free ' + id)};
    },
    capture: slot => events.push('save ' + slot.id),
    present: slot => events.push('show ' + slot.id),
  });
  const take = {scale: .5};
  function draw(frame: number) {
    if (!cache.show(take, frame)) cache.save(frame);
  }
  [1, 2, 1, 2, 3].forEach(draw);
  assert.equal(slots, 2);
  assert.deepEqual(events, ['save 1', 'save 2', 'show 1', 'show 2', 'save 1']);
  assert.equal(cache.show({...take}, 3), false);
  assert.deepEqual(events.slice(-2), ['free 2', 'free 1']);
  cache.clear();
  assert.equal(events.length, 7);
});
