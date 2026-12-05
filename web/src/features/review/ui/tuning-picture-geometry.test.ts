import assert from 'node:assert/strict';
import { test } from 'node:test';
import { musicReelTuning, musicReelTuningRound } from '#lib/platform/tuning/models/tuning-music-reel-fixture.ts';
import { tuningHitsAt, tuningPointerPoint, tuningTargetIds } from './tuning-picture-geometry.ts';

const overlap = () => ({ x: 0.4, y: 0.4, width: 0.3, height: 0.3 });

test('pan, zoom and two-up all use the painted frame box', () => {
  const left = { left: -100, top: 100, width: 800, height: 450 };
  const right = { left: 400, top: 120, width: 400, height: 225 };
  assert.deepEqual(tuningPointerPoint(left, 300, 325), { x: 0.5, y: 0.5 });
  assert.deepEqual(tuningPointerPoint(right, 600, 232.5), { x: 0.5, y: 0.5 });
});

test('click selects only targets visible on this frame, resolving overlaps in paint order', () => {
  const { round, values } = musicReelTuningRound.current;
  const resolved = musicReelTuning.resolve(round.subject, values);
  const point = { x: 0.5, y: 0.5 };
  const targets = tuningTargetIds(musicReelTuning.knobs);
  const at = (frame: number) => tuningHitsAt(point, targets, id => resolved.region(id, frame), []);
  assert.deepEqual(at(50), []);
  assert.deepEqual(at(84), ['before']);
  assert.deepEqual(at(105), ['after']);
  assert.deepEqual(tuningHitsAt(point, targets, overlap, []), ['after', 'before']);
  assert.deepEqual(tuningHitsAt(point, targets, overlap, ['before', 'before']), ['before', 'after']);
});
