import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sectionLength } from '#lib/timing/storyboard/models/section-length.ts';
import { directablePart } from '#lib/platform/tuning/models/tuning-object.ts';
import { initialTuningValues } from '#lib/platform/tuning/models/tuning-values.ts';
import { defineStoryboard } from '#lib/timing/storyboard/models/storyboard.ts';
import { defineVideo } from '#lib/picture/video/studio/video.ts';

await import('#lib/output/render/engine/tsx-test-hooks.ts');
const { defineVideoTuning, resolveCompositionVideo, compositionVideoFormat, proofFrame } = await import('./video-tuning.ts');

const subject = { kind: 'video', composition: 'credit' } as const;
const proof = { kind: 'frame', composition: 'credit', at: { scene: 'card', edge: 'end', offsetFrames: -1 } } as const;

function credit(fps: number, disconnect = false) {
  const hold = sectionLength('hold', {
    label: 'Hold the credit', initial: 4, step: 0.25,
    span: { from: { scene: 'card', edge: 'start' }, to: { scene: 'card', edge: 'end' } },
    fill: seconds => defineStoryboard({ title: 'Credit', fps, target: { seconds: 5, max: 6 }, scenes: {
      card: { seconds, onScreen: 'Credit', motion: 'Hold', cues: { print: 0.2 } },
      fade: { seconds: 1, onScreen: 'Logo', motion: 'Fade' },
    } }),
  });
  return defineVideoTuning({
    bindings: [{ subject, path: 'out/video.mp4' }, { subject: proof, path: 'out/stills/card.png' }],
    objects: [directablePart({ id: 'credit', label: 'Closing credit', properties: [hold] })],
    inspect: piece => ({ tracks: [{ label: 'Picture', intervals: [{
      label: 'Logo fade', from: piece.timeline.scene('fade').from, end: piece.timeline.end,
    }] }] }),
    build: read => defineVideo({
      title: 'Credit', storyboard: hold.fill(disconnect ? hold.initial : read(hold)),
      scenes: { card: clock => ({ id: clock.id, render: () => null }), fade: clock => ({ id: clock.id, render: () => null }) },
    }),
  });
}

test('changing section length shifts the cut and proof, preserves the entrance, and resolves once per candidate', () => {
  const tuning = credit(30), values = initialTuningValues(tuning.knobs), short = { hold: 2 };
  const a = tuning.resolve(subject, values), b = tuning.resolve(subject, short);
  const source = { default: a.piece, tuning };
  assert.strictEqual(resolveCompositionVideo(source, subject), a.piece);
  assert.strictEqual(resolveCompositionVideo(source, subject, short), b.piece);
  assert.deepEqual(b.moveEdge('hold', 1000), { hold: 5 });
  assert.deepEqual(b.moveEdge('hold', 59), { hold: 1.75 });
  assert.equal(b.lanes[0].grip?.frame, 60);
  assert.equal(compositionVideoFormat(b.piece).durationInFrames, 90);
  assert.equal(proofFrame(b.piece, proof), 59);
  assert.equal(proofFrame(a.piece, proof), 119);
  assert.equal(a.piece.timeline.cue('card.print'), b.piece.timeline.cue('card.print'));
  assert.equal(b.piece.timeline.scene('fade').from, 60);
  assert.deepEqual(b.tracks, [{ label: 'Picture', intervals: [{ label: 'Logo fade', from: 60, end: 90 }] }]);
  assert.equal(a.tracks?.[0].intervals[0].from, 120);
  assert.equal(proofFrame(resolveCompositionVideo({ ...source, tuning: credit(24) }, proof, short), proof), 47);
  assert.throws(() => resolveCompositionVideo(source, { ...proof, at: { ...proof.at, offsetFrames: -3 } }, short), /binding/);
  assert.throws(() => credit(30, true).resolve(subject, short), /fill must produce/);
});
