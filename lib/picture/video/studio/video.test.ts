import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineStoryboard } from '#lib/timing/storyboard/models/storyboard.ts';
import { defineVideo, laidVideoOf } from './video.ts';

const plan = (line: string) => defineStoryboard({
  title: 'A plan', target: { seconds: 5 }, voice: 'Kore',
  scenes: {
    open: { onScreen: 'The plate', motion: 'Shutter on "photo"', lines: { snap: { text: line, cues: { shutter: 'photo' } } } },
    close: { onScreen: 'The end card', motion: 'It fades in', seconds: 1 },
  },
});

test('defineVideo times the storyboard, binds each scene to its clock, and notes it with its row', () => {
  const video = defineVideo({
    title: 'A plan', storyboard: plan('Snap a photo.'),
    scenes: { open: (clock) => ({ id: clock.id, render: () => clock.cues.shutter }), close: (clock) => ({ id: clock.id, render: () => null }) },
  });
  // No take yet, so the line is estimated: placed, with no audio for a render to refuse.
  assert.equal(video.voice.snap.src, null);
  assert.deepEqual(laidVideoOf(video).scenes.map((scene) => [scene.id, scene.note]), [['open', 'The plate'], ['close', 'The end card']]);
});

test('defineVideo refuses a storyboard with a diagnostic, naming its scene and cue', () => {
  assert.throws(
    () => defineVideo({ title: 'A plan', storyboard: plan('Snap your plate.'), scenes: { open: (clock) => ({ id: clock.id, render: () => null }), close: (clock) => ({ id: clock.id, render: () => null }) } }),
    /the storyboard of A plan doesn't resolve:\n {2}scene open, line snap, cue shutter: cue shutter: "photo" isn't in/,
  );
});

test('a scored pickup after a silent scene moves fractional beats, the dry bed and its ring-out together', () => {
  const track = { src: 'music.wav', bpm: 120, beats: Array.from({ length: 11 }, (_, i) => i / 2),
    duration: 5.3, lufs: -10, fit: { source: 'song', spans: [], seams: [], downbeats: [0, 2, 4] } };
  const pickup = { sourceSeconds: 0.75, seconds: 1.5 };
  for (const steady of [true, false]) {
    const board = defineStoryboard({ title: 'Cue sheet', fps: 40, grid: { music: 'song', pickup, steady },
      scenes: { slate: { onScreen: 'Slate', motion: 'Hold', seconds: 1.25 }, number: {
        onScreen: 'Cast', motion: 'Enter', beats: 8, cues: { lock: { at: 'cut', frames: 60 }, syncopation: 1.75, final: 'end' },
      } }, landmarks: [{ name: 'Last hit', cue: 'number.final', downbeat: -1 }],
    });
    const video = defineVideo({ title: 'Cue sheet', storyboard: board, music: { song: track }, bed: { track: { ...track } },
      scenes: { slate: clock => ({ id: clock.id, render: () => null }), number: clock => ({ id: clock.id, render: () => null }) },
    });
    assert.deepEqual(video.bed?.pickup, { sourceSeconds: 0.75, seconds: 2.75 });
    assert.equal(video.timeline.cue('number.lock'), 110);
    assert.equal(video.timeline.cue('number.syncopation'), 115);
    assert.equal(video.timeline.beatAtFrame(115), 1.75);
    assert.equal(video.timeline.cue('number.final'), 240);
    assert.equal(video.timeline.end, 292);
    const placed = video.timeline.audio[0];
    assert.ok(placed.kind === 'music');
    assert.equal(placed.atSeconds, 2.75);
    assert.equal(placed.fromSeconds, 0.75);
    assert.equal(placed.track.duration, 5.3);
  }
});
