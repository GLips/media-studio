/** One LRU budget for the decoded held plates and GPU textures retained by all rehearsal panes. */
export function picturePreviewBudget(limit: number) {
  const entries = new Map<() => void, number>();
  let size = 0;
  function drop(dispose: () => void) {
    size -= entries.get(dispose) ?? 0;
    entries.delete(dispose);
  }
  return {
    touch(dispose: () => void, bytes: number) {
      drop(dispose);
      entries.set(dispose, bytes);
      size += bytes;
      while (size > limit) {
        const oldest = entries.keys().next().value!;
        drop(oldest);
        oldest();
      }
    },
    drop,
  };
}

export const rehearsalBytes = 128 * 1024 * 1024;
export const rehearsalBudget = picturePreviewBudget(rehearsalBytes);

