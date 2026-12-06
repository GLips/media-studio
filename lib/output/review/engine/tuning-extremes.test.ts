import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineRig } from '#lib/platform/tuning/models/rig.ts';
import { musicReelTuning, musicReelTuningRound } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
import { tuningBakeIntent } from './tuning-bake-intent.ts';
import { checkTuningPresentation } from './review-beat-audit.ts';
import { moveProperty, bindMoveProperty } from '#lib/platform/tuning/models/move-property.ts';
import { numberDomain } from '#lib/platform/tuning/models/property-domain.ts';
import { sweepControl, sweepGestures, checkMoveTravel } from './tuning-sweep.ts';
import { bindRepeat, repeatControl } from '#lib/platform/tuning/models/move-repeat.ts';
import { visibleControl } from './tuning-visibility.ts';
import { sampleTuningExtreme } from './tuning-extremes.ts';

const {current} = musicReelTuningRound;
const base = musicReelTuning.resolve(current.round.subject, current.values);
const knob = musicReelTuning.knobs[0];
const evidence = {requested: {x: .1, y: .3}, achieved: {x: .2, y: .4}, unit: 'H'};
const hand = defineRig({parts: [{id: 'hand'}], joints: {}, poses: {}, checks: [{ id: 'palm', label: 'Palm off rail',
  locate: (frame: number) => frame >= 64 && frame <= 66 ? {at: evidence.achieved, evidence} : null }]});

test('a drawable broken contact passes the gate and survives as a frame range for the baker', () => {
  const candidate = {...base, breakages: hand.breakages};
  const [example] = sampleTuningExtreme(candidate, knob, current.values);
  assert.equal(example.frame, 64);
  assert.equal(example.label, 'Palm off rail');
  assert.deepEqual(tuningBakeIntent(candidate)?.breakages, [{id: 'palm', label: 'Palm off rail', from: 64, end: 67,
    samples: [64, 65, 66].map(frame => ({frame, requested: evidence.requested, achieved: evidence.achieved, unit: evidence.unit}))}]);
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

test('quarter-exposure sweep detects a reverse or an instantaneous jump on a later, directed move', () => {
  const check = (sample: (f: number) => number) => {
    const control = moveProperty('turn', {label: 'Shoulders', domain: numberDomain({min: -180, max: 180})});
    const turn = bindMoveProperty(control, {turn: control.initial}, {from: 0, end: 20,
      travel: {from: 2, end: 16, direction: 'decreasing'}, base: sample});
    return checkMoveTravel({...base, propertyTracks: [turn]});
  };
  assert.doesNotThrow(() => check(f => 106 - 3 * f));
  assert.throws(() => check(f => f > 6 && f < 7 ? 106 : 106 - 3 * f), /Shoulders reverses/);
  assert.throws(() => check(f => f < 8 ? 106 : 21), /Shoulders jumps/);
});

const pixels = (level: number, frames: number[]) => new Map(frames.map(f => [f, Buffer.alloc(300, level)]));

test('a longer pause can change the picture only on the strike that follows it', async () => {
  const {round: {subject}, values} = current;
  const strikeAt = (v: typeof values) => 100 + 10 * Number(v[knob.id]);
  const score = {...musicReelTuning, resolve(s: typeof subject, v: typeof values) {
    const beat = {id: 'pause', label: 'Wait', description: 'Wait beside the water.', from: 0, end: 10, controls: [knob.id]};
    const from = strikeAt(v);
    return {...musicReelTuning.resolve(s, v), beats: [beat, {...beat, id: 'strike', from, end: from + 10, controls: []}]};
  }};
  const reader = {
    async pictures(v: typeof values, frames: number[]) {
      const from = strikeAt(v);
      return new Map(frames.map(f => [f, Buffer.alloc(300, f >= from && f < from + 10 ? 100 : 0)]));
    },
    sound: async () => Buffer.alloc(0),
  };
  const effect = await visibleControl(reader, score, subject, knob, {values, piece: score.resolve(subject, values), pixels: new Map()});
  assert.equal(effect?.kind, 'picture');
  assert.ok(effect.frame >= strikeAt(values) - 20);
});

test('a moving model with an unchanged or barely different picture fails the visible range sweep', async () => {
  const {values, round: {subject}} = current;
  const reader = {pictures: async () => new Map<number, Buffer>(), sound: async () => Buffer.alloc(0)};
  const origin = () => ({values, piece: base, pixels: new Map<number, Buffer>()});
  const effect = (delta: number) => visibleControl({...reader, pictures: async (candidate, frames) =>
    pixels(candidate === values ? 0 : delta, frames)}, musicReelTuning, subject, knob, origin());
  assert.equal(await effect(0), undefined);
  assert.equal(await effect(1), undefined);
  assert.equal((await effect(40))?.kind, 'picture');
});

test('swept numeric settings include ordinary on-grid values between the extremes', () => {
  const probes = sweepControl(base, musicReelTuning.knobs.find(k => k.id === 'turn.panelSize')!).probes;
  assert.deepEqual(probes.map(p => p.value), [.5, 1.5, 1, .75, 1.25]);
});

test('strip count cannot hide a speed or start handle that does nothing to the picture', async () => {
  const initial = {at: 3, period: 4, count: 2, size: .8};
  const wave = repeatControl('wave', {label: 'Wave', writes: ['wrist'], initial});
  const values = {...current.values, wave: initial};
  const piece = {...base, actionStrips: [bindRepeat(wave, values, {from: 10, end: 30})]};
  const [count, start, speed] = sweepGestures(piece, wave);
  assert.deepEqual([count.gesture, start.gesture, speed.gesture], ['count', 'start', 'speed']);
  const starts = [0, 19, 10, 5, 14], periods = [1, 8.5, 4.5, 2.5, 6.5];
  assert.equal(start.probes.length, starts.length);
  assert.equal(speed.probes.length, periods.length);
  start.probes.forEach((p, i) => assert.deepEqual(p.value, {...initial, at: starts[i]}));
  speed.probes.forEach((p, i) => assert.deepEqual(p.value, {...initial, period: periods[i]}));
  const reader = {pictures: async (v: typeof current.values, frames: number[]) =>
    pixels(typeof v.wave === 'object' && v.wave && 'count' in v.wave && v.wave.count !== 2 ? 100 : 0, frames),
    sound: async () => Buffer.alloc(0)};
  const proof = (gesture: typeof count) => visibleControl(reader, {...musicReelTuning, resolve: () => piece}, current.round.subject,
    wave, {values, piece, pixels: new Map()}, gesture);
  assert.equal((await proof(count))?.kind, 'picture');
  assert.equal(await proof(start), undefined);
  assert.equal(await proof(speed), undefined);
});
