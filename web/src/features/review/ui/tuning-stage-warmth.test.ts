import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stageWarmth } from './tuning-stage-warmth.ts';

test('editing a key retains the unmodified exposures across a trim, comparison, and candidate switch', () => {
  const warmth = stageWarmth('project:epoch');
  const candidate = { fps: 30, frames: 100, pictureInputs: (f: number) => String(f) };
  const take = {side: 'A' as const, offset: 0, resolved: candidate};
  const peer = {side: 'B' as const, offset: 1, resolved: candidate};
  const layer = {bytes: 4, resident: () => true, settle: () => Promise.resolve()};
  for (let f = 10; f < 20; f++) {
    warmth.note(take, f, 'backdrop', layer);
    warmth.note(peer, f+30, 'backdrop', layer);
  }
  const changed = { ...take, resolved: {...candidate, pictureInputs: (f: number) => f === 15 ? 'new-key' : String(f)} };
  assert.ok(warmth.canPrepare({take: changed, peer}, 12, 17, 30));
  const missing = Array.from({length: 6}, (_,i) => i+12).filter(f => !warmth.ready({take: changed, peer}, f, 30));
  assert.deepEqual(missing, [15]);
  assert.ok(warmth.ready({take, peer}, 15, 30));
  warmth.note(changed, 15, 'backdrop', layer);
  assert.ok(warmth.ready({take: changed, peer}, 15, 30));
});
