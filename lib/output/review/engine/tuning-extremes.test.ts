import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definePoseChecks } from '#lib/platform/tuning/models/pose-joint.ts';
import { musicReelTuning, musicReelTuningRound } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
import { tuningBakeIntent } from './tuning-bake-intent.ts';
import { sampleTuningExtreme } from './tuning-extremes.ts';

const {current} = musicReelTuningRound;
const base = musicReelTuning.resolve(current.round.subject, current.values);
const knob = musicReelTuning.knobs[0];
const locate = definePoseChecks([{ id: 'palm', label: 'Palm off rail',
  locate: (frame: number) => frame >= 64 && frame <= 66 ? {x: .2, y: .4} : null }]);

test('a drawable broken contact passes the gate and survives as a frame range for the baker', () => {
  const candidate = {...base, breakages: locate};
  assert.doesNotThrow(() => sampleTuningExtreme(candidate, knob, current.values));
  assert.deepEqual(tuningBakeIntent(candidate)?.breakages, [{id: 'palm', label: 'Palm off rail', from: 64, end: 67}]);
  assert.equal(tuningBakeIntent({...base, breakages: () => []}), undefined);
});

test('the gate samples between landmarks and identifies an invalid endpoint pose', () => {
  const candidate = {...base, samplePose: (frame: number) => [frame === 64 ? NaN : .25]};
  assert.throws(() => sampleTuningExtreme(candidate, knob, current.values), /Non-finite.*frame 64.pose/);
});
