import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StampBrushUnloading } from './stamp-brush.ts';
import { stampMarksList } from './stamp-mark-rows.ts';
import { placedStrokeMarks, type StampPlacementBrush, type StampStrokePoint } from './stamp-placement.ts';

// A brush whose every diameter-read part is live: size jitter, scatter in stamps, count growth and falloff.
const brush = (stepping: 'spread' | 'eachStamp'): StampPlacementBrush => ({
  tip: { roundness: 1, sampling: 'isotropic' },
  spacing: 0.3,
  stepping,
  dynamics: { size: { random: { kind: 'linear', amount: 0.5 } } },
  scatter: { count: 3, radius: 0.4, lateral: 0.2, reachIn: 'stamp', countGrowth: { diameter: 40, exponent: 0.7 } },
  rotation: { angle: 0, randomStart: false },
  flip: { x: false, y: false },
  blur: { amount: 0, jitter: 0 },
  taper: { start: 0.2, end: 0.2, size: 0.3, opacity: 0.5, shape: 0, pressure: 0 },
  falloff: 0.05,
  flow: 1,
});

test('a stroke at scale 0.5 places its stamps as a stroke half its diameter does', () => {
  const path: StampStrokePoint[] = [{ x: 0, y: 0 }, { x: 140, y: 30 }, { x: 260, y: -20 }];
  for (const stepping of ['spread', 'eachStamp'] as const) {
    const halved = placedStrokeMarks(path.map((p) => ({ ...p, scale: 0.5 })), brush(stepping), 64, 'half');
    assert.deepEqual(halved, placedStrokeMarks(path, brush(stepping), 32, 'half'), stepping);
  }
});

test('a loaded brush unloads along its stroke: full and wider at its start, spent by the paint it lays, its bristles lying across it', () => {
  const reach = 120, load: StampBrushUnloading = { areaPx: reach * 20, thins: 0.5, bristles: 16, streaks: 0.9, lean: 0.3, lift: 0.8, swell: 0.12, drift: 0.12 }, diameter = 20, path: StampStrokePoint[] = [{ x: 0, y: 0 }, { x: 10 * diameter, y: 0 }];
  const firm: StampPlacementBrush = { ...brush('spread'), dynamics: {}, falloff: 0, scatter: { count: 1, radius: 0, lateral: 0 }, taper: { ...brush('spread').taper, start: 0, end: 0, size: 1 } };
  const stamps = stampMarksList(placedStrokeMarks(path, { ...firm, load }, diameter, 'loaded'));
  const at = (x: number) => stamps.reduce((near, stamp) => (Math.abs(stamp.x - x) < Math.abs(near.x - x) ? stamp : near));
  assert.equal(stamps[0].load, 1);
  assert.ok(Math.abs(stamps[0].diameter - diameter * (1 + load.swell)) < 1e-3);
  const loads = [0.5, 2, 4, 5.75].map((d) => at(d * diameter).load);
  assert.ok(loads.every((left, k) => k === 0 || left < loads[k - 1]), `falls along the stroke: ${loads.join(', ')}`);
  assert.ok(stamps.filter((stamp) => stamp.x >= reach).every((stamp) => stamp.load === 0), 'spent past its reach');
  assert.ok(stamps.every((stamp) => Math.abs(Math.cos(stamp.acrossTurn)) < 1e-6), 'its bristles lie across a level stroke');
  // The same brush unloaded lays every stamp at a full load and its own diameter.
  assert.ok(stampMarksList(placedStrokeMarks(path, firm, diameter, 'loaded')).every((stamp) => stamp.load === 1 && Math.abs(stamp.diameter - diameter) < 1e-3));
  // A deposit's second subpath dips the brush again: full at its start, and its tail lifts as the first's does.
  const twice = stampMarksList(placedStrokeMarks([...path, { x: 0, y: 100, lift: true }, { x: 10 * diameter, y: 100 }], { ...firm, load }, diameter, 'loaded'));
  const second = twice.filter((stamp) => stamp.y > 50), first = twice.filter((stamp) => stamp.y < 50);
  // Its first stamp lands within a step of the lift's far end, so nearly full.
  assert.ok(second[0].load > 0.9 && second[0].diameter > diameter * (1 + 0.9 * load.swell), `full again after a lift: ${second[0].load}`);
  assert.ok(first.filter((stamp) => stamp.x >= reach).every((stamp) => stamp.load === 0), 'the first spends its own load');
  assert.ok(second.filter((stamp) => stamp.x >= reach).every((stamp) => stamp.load === 0), 'the second spends its own load');
  // It's spent by paint laid, not paper crossed: a line a tenth as wide is still loaded at the stroke's end, short of its lift.
  const fine = stampMarksList(placedStrokeMarks(path, { ...firm, load }, diameter / 10, 'loaded'));
  assert.ok(fine.filter((stamp) => stamp.x < 9 * diameter).every((stamp) => stamp.load > 0.7), 'a fine line carries ten times as far');
});
