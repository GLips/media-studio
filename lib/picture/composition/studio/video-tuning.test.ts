import assert from 'node:assert/strict';
import { test } from 'node:test';
import { numberKnob } from '#lib/platform/tuning/models/tuning-knobs.ts';
import { initialTuningValues } from '#lib/platform/tuning/models/tuning-values.ts';
import { defineVideo } from '#lib/picture/video/studio/video.ts';

await import('#lib/output/render/engine/tsx-test-hooks.ts');
const { defineVideoTuning, resolveCompositionVideo, compositionVideoFormat, proofFrame } = await import('./video-tuning.ts');

test('two simultaneous inputs resolve independent video lengths and proof frames, including after a source reload', () => {
  const hold = numberKnob('hold', { label: 'Hold', initial: 4, min: 1, max: 5 });
  const subject = { kind: 'video', composition: 'credit' } as const;
  const proof = { kind: 'frame', composition: 'credit', at: { scene: 'card', edge: 'end', offsetFrames: -1 } } as const;
  const make = (fps: number) => defineVideoTuning({
    bindings: [{ subject, path: 'out/video.mp4' }, { subject: proof, path: 'out/stills/card.png' }],
    knobs: [hold],
    build: read => defineVideo({
      title: 'Credit', storyboard: { title: 'Credit', fps, scenes: { card: { seconds: read(hold), onScreen: 'Credit', motion: 'Hold' } } },
      scenes: { card: clock => ({ id: clock.id, render: () => null }) },
    }),
  });
  const values = initialTuningValues([hold]), short = { hold: 2 };
  const tuning = make(30), source = { default: tuning.resolve(subject, values).piece, tuning };
  const a = resolveCompositionVideo(source, subject), b = resolveCompositionVideo(source, subject, short);
  assert.equal(compositionVideoFormat(b).durationInFrames, 60);
  assert.equal(proofFrame(b, proof), 59);
  assert.equal(proofFrame(a, proof), 119);
  assert.strictEqual(resolveCompositionVideo(source, subject, short), b);
  assert.equal(proofFrame(resolveCompositionVideo({ ...source, tuning: make(24) }, proof, short), proof), 47);
  assert.throws(() => resolveCompositionVideo(source, { ...proof, at: { ...proof.at, offsetFrames: -3 } }, short), /binding/);
});
