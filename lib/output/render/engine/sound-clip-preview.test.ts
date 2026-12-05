import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { Thumbnail } from '@remotion/player';
import { createElement, useContext } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Internals, useCurrentFrame } from 'remotion';

// Inspect what the Player hands its decoder, including clips prepared before their first visible frame.
function InspectAudio({ trimBefore, trimAfter, volume, loopVolumeCurveBehavior }: {
  trimBefore: number; trimAfter: number; volume: number | ((frame: number) => number); loopVolumeCurveBehavior?: string;
}) {
  const sequence = useContext(Internals.SequenceContext);
  return createElement('output', {
    'data-placement': [sequence?.absoluteFrom, sequence?.durationInFrames, sequence?.premounting, trimBefore, trimAfter].join(','),
    'data-level': typeof volume === 'number' ? volume : volume(15), 'data-loop-behavior': loopVolumeCurveBehavior,
  });
}
Object.assign(globalThis, { inspectSoundClipPreview: InspectAudio });
await import('./tsx-test-hooks.ts');
const hook = registerHooks({
  resolve(specifier, context, next) {
    return specifier === '@remotion/media' && context.parentURL?.endsWith('/sound-clip.tsx')
      ? { url: 'data:text/javascript,export const Audio=globalThis.inspectSoundClipPreview', shortCircuit: true }
      : next(specifier, context);
  },
});
const { SoundClip } = await import('#lib/timing/sound/studio/sound-clip.tsx');
hook.deregister();

test('a fractional one-frame attack prepares in advance and keeps its whole source attack and tail', () => {
  function Pickup() {
    const frame = useCurrentFrame();
    return createElement(SoundClip, { src: 'sax.wav', t: frame / 30, at: 1.925, from: .5, duration: .028 });
  }
  function scheduledAt(frame: number) {
    const html = renderToStaticMarkup(createElement(Thumbnail, { component: Pickup, compositionWidth: 16, compositionHeight: 16,
      durationInFrames: 120, fps: 30, frameToDisplay: frame }));
    return /data-placement="([^"]+)"/.exec(html)?.[1];
  }
  const prepared = [57.75, .028 * 30, true, 15, (.5 + .028) * 30].join(',');
  assert.equal(scheduledAt(20), undefined);
  assert.equal(scheduledAt(30), prepared);
  assert.equal(scheduledAt(57), prepared);
  assert.equal(scheduledAt(58), prepared.replace('true', 'false'));
  assert.equal(scheduledAt(59), undefined);
});

test('a seek into a subframe fade replaces its old automation at the new playback rate', async () => {
  const { schedulePreviewEnvelope } = await import('#lib/timing/sound/studio/preview-sound-envelope.tsx');
  const events: number[][] = [];
  const record = (...args: number[]) => { events.push(args); };
  const gain = { cancelScheduledValues: record, setValueAtTime: record, linearRampToValueAtTime: record };
  schedulePreviewEnvelope(gain, [[0, .4], [.022, .4], [.034, 0]], 3.014, 3, 2);
  assert.deepEqual(events.map(args => args.map(value => Number(value.toFixed(6)))), [[3.014], [.2, 3.014], [0, 3.017]]);
});

test('preview without a Web Audio bus follows the source gain across loops', () => {
  const Clip = () => createElement(SoundClip, { src: 'bed.wav', at: 0, t: useCurrentFrame() / 30,
    duration: 3, loop: true, volume: (seconds: number) => seconds * .5 });
  const html = renderToStaticMarkup(createElement(Thumbnail, { component: Clip, compositionWidth: 16, compositionHeight: 16,
    durationInFrames: 90, fps: 30, frameToDisplay: 15 }));
  assert.match(html, /data-level="0.25"/);
  assert.match(html, /data-loop-behavior="extend"/);
});
