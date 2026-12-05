import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beatDrag, beatKnob, checkPerformanceBindings, performanceLane } from './tuning-performance.ts';

const slip = beatKnob('slip', { label: 'Slip', initial: 0.5, step: 0.1 });
const slipFrame = (threshold: number) => 150 + Math.round(20 * Math.sqrt(threshold));
const chain = (from: number, until: number) => performanceLane({ id: 'roof', label: 'On the roof',
  beats: [{id: 'hey', label: 'Hey', frame: from}, {id: 'slip', label: 'Slip', frame: until,
    drag: beatDrag(slip, frame => ((Math.max(150, frame) - 150) / 20) ** 2) }],
  curve: { label: 'Angle', min: 0, max: 180, unit: '°', sample: frame => frame / 10 },
});

test('the bound printed on a beat also governs its inverse on the captured clock', () => {
  const release = beatKnob('release', { label: 'Release', initial: 3, step: 1 });
  const lane = performanceLane({ id: 'fall', label: 'Fall', beats: [
    { id: 'hand', label: 'Hand opens', frame: 90 },
    { id: 'release', label: 'Release', frame: 93, drag: beatDrag(release, frame => frame - 90, {rippleTo: 'kitchen'}) },
    { id: 'freeze', label: 'Freeze', frame: 97, gap: 3 },
    { id: 'kitchen', label: 'Kitchen', frame: 106, gap: 1 },
  ] });
  const inverse = lane.beats[1].drag!;
  assert.equal(inverse.limits?.min.frame, 90);
  assert.equal(inverse.limits?.max?.frame, 102);
  assert.equal(inverse.valueAtFrame(-500), 0);
  assert.equal(inverse.valueAtFrame(96), 6);
  assert.equal(inverse.valueAtFrame(500), 12);
});

test('markers can direct a physical threshold using the inverse of its sampled motion, bounded to the control grid', () => {
  const lane = chain(100, slipFrame(.5)), marker = lane.beats[1].drag!;
  assert.equal(marker.knob, slip.id);
  assert.equal(marker.valueAtFrame(166), .6);
  assert.equal(slipFrame(marker.valueAtFrame(166)), 165);
  assert.equal(marker.valueAtFrame(50), 0);
  assert.equal(lane.curve?.points.find(p => p.frame === slipFrame(.5))?.value, 16.4);
});

test('physical landmarks survive decimation and a backwards or missing beat cannot enter a cut', () => {
  const long = chain(0, 6003);
  assert.equal(long.curve?.points.at(-1)?.frame, 6003);
  assert.ok(long.curve.points.length <= 258);
  assert.throws(() => chain(45, 44), /causal/);
  assert.throws(() => checkPerformanceBindings([slip], [], 30), /needs a draggable/);
  assert.throws(() => checkPerformanceBindings([], [long], 7000), /undeclared/);
  assert.throws(() => checkPerformanceBindings([slip], [long], 6003), /beyond this cut/);
  assert.doesNotThrow(() => checkPerformanceBindings([slip], [chain(22, 22)], 23));
});
