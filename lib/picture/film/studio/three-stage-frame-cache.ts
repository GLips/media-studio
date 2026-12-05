import type { PictureDraft } from '#lib/picture/frame/models/picture-draft.ts';

/** A bounded cache of completed exposures for one live stage and candidate. Reuse the oldest slot on long passages. */
export function createStageFrameCache<T extends { destroy(): void }>(bytesPerFrame: number, ops: {
  allocate(): T; capture(frame: T): void; present(frame: T): void;
}) {
  const capacity = Math.floor(128 * 1024 * 1024 / bytesPerFrame);
  const frames = new Map<number, T>();
  let candidate: PictureDraft | null = null;
  function clear() {
    for (const texture of frames.values()) texture.destroy();
    frames.clear();
    candidate = null;
  }
  return {
    clear, capacity,
    show(scope: PictureDraft, frame: number) {
      if (scope !== candidate) { clear(); candidate = scope; }
      const texture = frames.get(frame);
      if (!texture) return false;
      ops.present(texture);
      return true;
    },
    save(frame: number) {
      if (!capacity) return;
      const first = frames.keys().next();
      let texture: T | undefined;
      if (frames.size >= capacity && !first.done) {
        texture = frames.get(first.value);
        frames.delete(first.value);
      }
      texture ??= ops.allocate();
      frames.set(frame, texture);
      ops.capture(texture);
    },
  };
}
