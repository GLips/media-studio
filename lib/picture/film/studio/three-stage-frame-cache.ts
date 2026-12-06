import { rehearsalBudget, rehearsalBytes } from '#lib/picture/frame/studio/picture-preview-budget.ts';

/** Caches declared layer inputs. All stage instances share one LRU texture budget. */
export function createStageFrameCache<T extends { destroy(): void }>(bytesPerFrame: number, ops: {
  allocate(): T; capture(frame: T): void; present(frame: T): void;
}, budget = rehearsalBudget) {
  const capacity = Math.floor(rehearsalBytes / bytesPerFrame);
  const frames = new Map<string, { texture: T; dispose: () => void }>();
  let visible: string | null = null;
  return {
    clear() {
      for (const { dispose } of frames.values()) { budget.drop(dispose); dispose(); }
      visible = null;
    },
    capacity,
    has: (key: string) => frames.has(key),
    show(key: string) {
      // A held canvas already displays these pixels, even after its cache copy was evicted.
      if (key === visible) return true;
      const hit = frames.get(key);
      if (!hit) return false;
      budget.touch(hit.dispose, bytesPerFrame);
      ops.present(hit.texture);
      visible = key;
      return true;
    },
    save(key: string) {
      visible = key;
      if (!capacity) return;
      const texture = ops.allocate();
      const dispose = () => { frames.delete(key); texture.destroy(); };
      ops.capture(texture);
      frames.set(key, { texture, dispose });
      budget.touch(dispose, bytesPerFrame);
    },
  };
}
