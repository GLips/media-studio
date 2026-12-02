import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKeptByBytes } from './stamp-kept-memo.ts';

test('streaming drawings retain a bounded LRU subset of the ordinary memo', () => {
  const memo = createKeptByBytes<string, string>(100, 30);
  memo.set('light', 'light', 60);
  for (const key of ['a', 'b', 'c']) memo.set(key, key, 10, true);
  memo.get('a');
  memo.set('d', 'd', 10, true);
  assert.equal(memo.get('b'), undefined);
  assert.equal(memo.get('a'), 'a');
  memo.set('d', 'd', 35, true);
  assert.equal(memo.get('d'), undefined);
  assert.deepEqual(memo.held(), { count: 3, bytes: 80 });
  assert.equal(memo.get('light'), 'light');
  memo.set('next', 'next', 40);
  assert.deepEqual(memo.held(), { count: 2, bytes: 100 });
});
