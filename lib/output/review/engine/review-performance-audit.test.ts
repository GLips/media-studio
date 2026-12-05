import assert from 'node:assert/strict';
import { test } from 'node:test';
import { musicReelTuning, musicReelTuningRound } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
import { beatDrag, beatKnob, performanceLane } from '#lib/platform/tuning/models/tuning-performance.ts';
import type { TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { auditPerformanceBeats } from './review-performance-audit.ts';

test('a frame drag must land on the candidate clock even if its value is relative to another beat', () => {
  const { current } = musicReelTuningRound;
  const base = musicReelTuning.resolve(current.round.subject, current.values);
  const slip = beatKnob('slip', {label: 'Slip', initial: 2, min: 1, max: 3, step: 1});
  function audit(origin: number) {
    function resolve(values: TuningValues) {
      const threshold = values.slip;
      if (!slip.editor.validate(threshold)) throw new Error('Invalid threshold');
      return {...base, performances: [performanceLane({id: 'roof', label: 'Roof', beats: [{
        id: 'slip', label: 'Slip', frame: 20 + threshold * 10, drag: beatDrag(slip, frame => (frame - origin) / 10),
      }]})]};
    }
    const source = {slip: slip.initial};
    return auditPerformanceBeats(resolve(source), [slip], source, resolve);
  }
  assert.doesNotThrow(() => audit(20));
  assert.throws(() => audit(0), /Dragging Slip to frame 30 gives frame 50/);
});
