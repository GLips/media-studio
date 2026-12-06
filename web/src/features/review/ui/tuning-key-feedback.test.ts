import assert from 'node:assert/strict';
import { test } from 'node:test';
import { numberDomain } from '#lib/platform/tuning/models/property-domain.ts';
import { setPropertyKey } from '#lib/platform/tuning/models/property-keys.ts';
import { bindPropertyTrack, propertyTrack } from '#lib/platform/tuning/models/property-track.ts';
import { tuningKeyFeedback } from './tuning-key-feedback.ts';

test('an earlier key identifies the last key and its actual return on a held drawing clock', () => {
  const position = propertyTrack('bill', {label: 'Bill dip', domain: numberDomain({min: 0, max: 1})});
  const layer = setPropertyKey(setPropertyKey(position.initial, 2, .5), 5, .8);
  // Eight drawings per second, delivered at 30 fps. Drawing 5 appears on frame 19; drawing 8 on frame 30.
  const clock = {toFrame: (d: number) => Math.ceil(d*30/8), toLocal: (f: number) => Math.floor(f*8/30)};
  const track = bindPropertyTrack(position, {bill: layer}, {from: 0, end: 60, clock, base: () => 0});
  assert.equal(tuningKeyFeedback(track, layer.runs[0], 8, 30),
    'Bill dip keyed at 0.27 s. Blends back over 0.37 s after the last key at 0.63 s.');
  assert.equal(tuningKeyFeedback({...track, end: 25}, layer.runs[0], 19, 30),
    'Bill dip keyed at 0.63 s. The cut comes before the full return.');
});
