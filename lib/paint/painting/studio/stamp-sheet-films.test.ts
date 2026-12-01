// A warm render restores a solve's films from the disk, under no encoder: none may give up another before all are in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stampPaintGpuCache } from './stamp-paint-gpu-cache.ts';
import type { StampPaintGpuOwner } from './stamp-paint-gpu-owner.ts';
import { adoptStampSheetFilms, holdStampSheetFilms } from './stamp-sheet-films.ts';

/** A film's record as stampSheetFilmRecord writes it: 100 bytes of r8unorm, 10 px square. */
function filmRecord(): ArrayBuffer {
  const head = new TextEncoder().encode(JSON.stringify({ box: { x: 0, y: 0, w: 10, h: 10 }, layers: 1, format: 'r8unorm', rowBytes: 256 }));
  const at = Math.ceil((4 + head.byteLength) / 8) * 8, record = new Uint8Array(at + 256 * 10);
  new DataView(record.buffer).setUint32(0, head.byteLength, true);
  record.set(head, 4);
  return record.buffer;
}

test("a solve's films restored from the disk are all kept, though the cache is full of films another reader holds", () => {
  Object.assign(globalThis, { GPUTextureUsage: { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4 } });
  const device = { createTexture: () => ({ destroy: () => {} }) as unknown as GPUTexture, queue: { writeTexture: () => {} } };
  const cache = stampPaintGpuCache(device, 300), owner = { cache, device } as unknown as StampPaintGpuOwner;
  // Another sheet's films, held until its composite is laid, fill the budget but for one.
  const other = adoptStampSheetFilms(owner, 'other', [filmRecord(), filmRecord()]);
  const holding = holdStampSheetFilms(owner, other);
  const restored = adoptStampSheetFilms(owner, 'restored', [filmRecord(), filmRecord()]);
  assert.doesNotThrow(() => holdStampSheetFilms(owner, restored)());
  holding();
});
