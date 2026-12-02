// stamp-storage-window.ts: the window of a storage buffer a pass binds to reach some of its bytes. A window's size is
// fixed per buffer, so a bind group binding it at a dynamic offset is made once, however many layers each read a part.

/** The storage binding limits a window keeps within: GPUSupportedLimits' own. */
export type StampStorageLimits = Pick<GPUSupportedLimits, 'minStorageBufferOffsetAlignment' | 'maxStorageBufferBindingSize'>;

/**
 * The window of a `bufferSize`-byte buffer holding bytes `start` to `end`: the whole buffer when it's within the
 * binding limit, else one an alignment short of the limit, ending at the buffer's end or starting at the aligned offset
 * at or below `start`. Throws when the bytes are more than a window holds.
 */
export function stampStorageWindow(limits: StampStorageLimits, bufferSize: number, start: number, end: number): { offset: number; size: number } {
  const align = limits.minStorageBufferOffsetAlignment, most = (Math.floor(limits.maxStorageBufferBindingSize / align) - 1) * align;
  const tail = bufferSize - most;
  // Past the limit, the window takes the tail's unaligned remainder too, so it can end at the buffer's end.
  const size = tail <= 0 ? bufferSize : bufferSize - (tail - (tail % align)), offset = Math.min(start - (start % align), bufferSize - size);
  if (end > offset + size) throw new Error(`stamp paint: a layer's ${end - start} bytes of stamps pass the ${size} a pass binds`);
  return { offset, size };
}
