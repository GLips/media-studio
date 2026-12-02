import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stampStorageWindow } from './stamp-storage-window.ts';

const limits = { minStorageBufferOffsetAlignment: 256, maxStorageBufferBindingSize: 4096 };

test('a buffer past the binding limit is bound through one window size wherever its bytes lie', () => {
  const size = 10_000, at = [0, 3000, 9000].map((start) => stampStorageWindow(limits, size, start, start + 500));
  assert.equal(new Set(at.map((window) => window.size)).size, 1);
  for (const [i, start] of [0, 3000, 9000].entries()) {
    const { offset, size: bound } = at[i];
    assert.equal(offset % 256, 0);
    assert.ok(offset <= start && start + 500 <= offset + bound && offset + bound <= size && bound <= 4096);
  }
});

test('a buffer within the limit binds whole, and bytes past a window are refused', () => {
  assert.deepEqual(stampStorageWindow(limits, 1000, 600, 900), { offset: 0, size: 1000 });
  assert.throws(() => stampStorageWindow(limits, 10_000, 0, 5000), /pass the/);
});
