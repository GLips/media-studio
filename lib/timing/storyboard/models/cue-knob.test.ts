import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cueKnob } from './cue-knob.ts';
import { timingEdgeOf } from './timing-edge.ts';
import { resolveStoryboard } from './resolve-storyboard.ts';
import { defineStoryboard, type Storyboard } from './storyboard.ts';

const row = { onScreen: 'A panel', motion: 'Slides in' };
const board = defineStoryboard({
  title: 'Fitted pickup', fps: 30, grid: { music: 'bed' }, pictureLeadFrames: 2,
  landmarks: [{ name: 'last hit', cue: 'turn.stop', downbeat: -1 }],
  scenes: { lead: { ...row, seconds: 0.53 }, hook: { ...row, beats: 2 }, turn: { ...row, beats: 4, cues: { reveal: 2, stop: 'end' } } },
});
const music = { bed: { bpm: 120, duration: 3.91, beats: [0.15, 0.65, 1.13, 1.60, 2.22, 2.7, 3.26], fit: { downbeats: [0.15, 3.26] } } };
function resolve(candidate: Storyboard) {
  const result = resolveStoryboard(candidate, { music });
  assert.ok(result.timeline, JSON.stringify(result.diagnostics));
  return result.timeline;
}

test('a fitted bar inverts each requested video frame, including picture lead and a non-musical introduction', () => {
  const knob = cueKnob(board, 'turn.reveal', { label: 'When', min: 0, max: 3 });
  const base = resolve(board), turn = base.scene('turn');
  assert.equal(knob.initial, board.scenes.turn.cues.reveal);
  for (let frame = turn.origin; frame <= turn.beatFrames[3]; frame++) {
    const candidate = resolve(knob.storyboard(timingEdgeOf(knob)!.valueAtFrame(base, frame, knob.initial)));
    assert.equal(candidate.cue('turn.reveal'), frame);
    assert.deepEqual(candidate.beatFrames, base.beatFrames);
    assert.equal(candidate.scene('turn').end, turn.end);
  }
});

test('a frame nudge on a hard grid advances a legal step and stops at a non-aligned maximum', () => {
  const knob = cueKnob(board, 'turn.reveal', { label: 'When', min: 0, max: 3.1, step: 0.5 });
  const base = resolve(board), edge = base.cue('turn.reveal');
  assert.equal(timingEdgeOf(knob)!.valueAtFrame(base, edge, 2), 2);
  assert.equal(timingEdgeOf(knob)!.valueAtFrame(base, edge - 1, 2), 1.5);
  assert.equal(timingEdgeOf(knob)!.valueAtFrame(base, edge + 1, 2), 2.5);
  assert.equal(timingEdgeOf(knob)!.valueAtFrame(base, 10000, 2), 3);
  assert.throws(() => knob.storyboard(1.9), /Invalid/);
});
