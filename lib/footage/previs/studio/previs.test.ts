import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previsClipStretches } from './previs.ts';

test('a retime that holds the first frame then plays splits into a frozen stretch and a playing one', () => {
  const stretches = previsClipStretches([[0, 0], [1, 0], [3, 4]], 4, 0, 5);
  assert.deepEqual(stretches, [
    { from: 0, to: 1, source: 0, rate: 0 },
    { from: 1, to: 3, source: 0, rate: 2 },
    { from: 3, to: 5, source: 4, rate: 0 },
  ]);
});
