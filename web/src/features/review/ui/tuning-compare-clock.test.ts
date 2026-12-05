import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tuningComparedFrame } from './tuning-compare-clock.ts';

const cue = (frame: number, label: string) => ({ frame, label, kind: 'cue' as const });

test('compare runs at natural speed from the cue preceding the edited join and parks the shorter side', () => {
  const working = { frames: 180, fps: 30, magnets: [cue(25, 'Intro'), cue(60, 'Turn'), cue(95, 'Reveal')] };
  const original = { frames: 127, fps: 30, magnets: [cue(25, 'Intro'), cue(58, 'Turn'), cue(90, 'Reveal')] };
  assert.equal(tuningComparedFrame(95, working, original, 95), 93);
  assert.equal(tuningComparedFrame(100, working, original, 95), 98);
  assert.equal(tuningComparedFrame(160, working, original, 95), 126);
});

test('without a shared named cue compare aligns by elapsed seconds', () => {
  const working = { frames: 100, fps: 30, magnets: [cue(30, 'Start')] };
  const proof = { frames: 35, fps: 24, magnets: [] };
  assert.equal(tuningComparedFrame(10, working, proof, 60), 8);
  assert.equal(tuningComparedFrame(-2, working, proof, 60), 0);
});
