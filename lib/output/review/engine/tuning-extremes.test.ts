import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definePoseChecks } from '#lib/platform/tuning/models/pose-joint.ts';
import { musicReelTuning, musicReelTuningRound } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
import { tuningBakeIntent } from './tuning-bake-intent.ts';
import { checkTuningPresentation } from './review-beat-audit.ts';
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

test('a beat can keep a timing control in details and must describe it there in director units', () => {
  const controls = musicReelTuning.knobs.map(({id, label}) => ({ id, label, description: 'Set how the panel slides into view.' }));
  const ids = controls.map(k => k.id);
  const beat = { id: 'reveal', label: 'Panel arrives', description: 'The panel slides up over the title at 2.00 s.', from: 60, end: 120,
    controls: ids.slice(2), details: ids.slice(0, 2) };
  const candidate = { ...base, beats: [beat] };
  assert.doesNotThrow(() => checkTuningPresentation(controls, [], candidate));
  assert.throws(() => checkTuningPresentation(controls, [], { ...base, beats: [{ ...beat, controls: ids, details: [] }] }), /one to three/);
  for (const unit of ['fr', 'frames', 'F']) {
    const details = { ...controls[0], unit };
    assert.equal(musicReelTuning.knobs[0].editor.view, 'timing');
    assert.throws(() => checkTuningPresentation([details, ...controls.slice(1)], [], candidate), /in seconds/);
  }
  for (const text of [{label: 'Lean into greeting 34 fr'}, {description: 'Hold the pose for 3 frames.'}])
    assert.throws(() => checkTuningPresentation([{...controls[0], ...text}, ...controls.slice(1)], [], candidate), /in seconds/);
  assert.throws(() => checkTuningPresentation([controls[0], { ...controls[1], description: '' }, ...controls.slice(2)], [], candidate), /plain language/);
});
