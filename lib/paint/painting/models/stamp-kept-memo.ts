// stamp-kept-memo.ts: the paint engine's bounded memos, kept by bytes, the least recently asked for given up first.
// Finding a value counts as asking for it.

/** What a memo keeps: how many values, and about how many bytes they hold. */
export type StampKeptHeld = { readonly count: number; readonly bytes: number };

/** Values by key, each holding about `bytes`, at most a budget of them all. */
export type StampKeptByBytes<K, V> = {
  readonly get: (key: K) => V | undefined;
  /** Keeps `value`, giving up the least recently asked for past the budget; one larger than the budget alone isn't kept. */
  readonly set: (key: K, value: V, bytes: number, shortLived?: boolean) => void;
  readonly held: () => StampKeptHeld;
  /** Every key and value kept, least recently asked for first, asking for none. */
  readonly entries: () => (readonly [K, V])[];
};

/** Canvas-dependent selections and placements each keep roughly two heavy oil drawings for prefix reuse. */
export const STAMP_CANVAS_MEMO_BYTES = 256 * 2 ** 20;

/** Keep the most recently used values under the total budget and the short-lived subset under its own budget. */
export function createKeptByBytes<K, V>(maxBytes: number, shortLivedBytes = maxBytes): StampKeptByBytes<K, V> {
  const kept = new Map<K, { readonly value: V; readonly bytes: number }>();
  const recent = new Set<K>();
  let keptBytes = 0, recentBytes = 0;
  const forget = (key: K) => {
    const entry = kept.get(key);
    if (!entry) return;
    kept.delete(key);
    keptBytes -= entry.bytes;
    if (recent.delete(key)) recentBytes -= entry.bytes;
  };
  return {
    get: (key) => {
      const entry = kept.get(key);
      if (!entry) return undefined;
      kept.delete(key);
      kept.set(key, entry);
      if (recent.delete(key)) recent.add(key);
      return entry.value;
    },
    set: (key, value, bytes, shortLived = false) => {
      forget(key);
      if (bytes > maxBytes || (shortLived && bytes > shortLivedBytes)) return;
      if (shortLived) {
        recent.add(key);
        recentBytes += bytes;
        for (const oldest of recent) {
          if (recentBytes <= shortLivedBytes) break;
          forget(oldest);
        }
      }
      kept.set(key, { value, bytes });
      keptBytes += bytes;
      for (const oldest of kept.keys()) {
        if (keptBytes <= maxBytes) break;
        forget(oldest);
      }
    },
    held: () => ({ count: kept.size, bytes: keptBytes }),
    entries: () => Array.from(kept, ([key, { value }]) => [key, value] as const),
  };
}
