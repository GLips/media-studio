import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stageWarmth, warmStagePassage } from './tuning-stage-warmth.ts';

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

test('a scene leaving the warm range releases its registrations and prevents playback over missing plates', async t => {
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = callback => { queueMicrotask(() => callback(0)); return 1; };
  t.after(() => { globalThis.requestAnimationFrame = original; });
  const warmth = stageWarmth('project:epoch');
  const take = {side: 'A' as const, offset: 0, resolved: {fps: 30, frames: 6, pictureInputs: String}};
  let mounted = '', lifetime = new AbortController();
  function seek(frame: number) {
    const next = frame < 3 ? 'water' : 'reeds';
    if (next !== mounted) {
      lifetime.abort();
      warmth.forgetLayer(mounted);
      mounted = next;
      lifetime = new AbortController();
    }
    const {signal} = lifetime;
    warmth.note(take, frame, mounted, {bytes: 4, resident: () => !signal.aborted, settle: () => Promise.resolve()});
  }
  const host = {seek, resume: 0, settled: () => true, signal: t.signal};
  assert.equal(await warmStagePassage(warmth, {take}, 0, 5, 30, host), false);
  assert.equal(mounted, 'water');
  assert.equal(warmth.ready({take}, 5, 30), false);
  assert.equal(await warmStagePassage(warmth, {take}, 0, 2, 30, host), true);
  seek(3);
  seek(0);
  assert.equal(warmth.entries({take}, 0, 30).length, 1);
  assert.equal(warmth.ready({take}, 0, 30), true);
});
