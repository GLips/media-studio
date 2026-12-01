import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMurmur128, textsMurmur128Hex } from './murmur128.ts';

test('a hash read mid-stream is the hash of what it was fed, and feeding on reads the longer stream; no two of them alike', () => {
  const words = [0, 1, -1, 0x7fffffff, 5, 0, 0, 9, 1, 2];
  const streamed = createMurmur128(), seen = new Set<string>();
  for (let n = 0; n <= words.length; n++) {
    const fresh = createMurmur128();
    for (const word of words.slice(0, n)) fresh.word(word);
    assert.equal(streamed.hex(), fresh.hex(), `${n} words`);
    seen.add(fresh.hex());
    if (n < words.length) streamed.word(words[n]);
  }
  assert.equal(seen.size, words.length + 1);
  assert.match(streamed.hex(), /^[0-9a-f]{32}$/);
  assert.notEqual(textsMurmur128Hex('ab'), textsMurmur128Hex('a', 'b'));
  assert.notEqual(textsMurmur128Hex('a\u0000'), textsMurmur128Hex('a'));
});
