// A silhouette shared by many deposits costs a distance test against every edge at every texel.
// Keep its coverage on this device between prefix solves. A solve holds its views through its last submit.
import type { CompiledStampArea } from '../models/stamp-area.ts';
import type { StampPointBox, StampStage } from '../models/stamp-stage.ts';
import type { StampGpuCacheStore } from './stamp-paint-gpu-cache.ts';
import type { StampPaintGpuOwner } from './stamp-paint-gpu-owner.ts';
import { STAMP_REGION_FORMAT } from './stamp-region-textures.ts';

const stores = new WeakMap<StampPaintGpuOwner, StampGpuCacheStore<StampPointBox>>();
const ids = new WeakMap<CompiledStampArea, number>();
let next = 0;

export function stampSheetRegionCache(owner: StampPaintGpuOwner, stage: StampStage, encoder: GPUCommandEncoder, holds: ((loaded: boolean) => void)[]) {
  const store = stores.get(owner) ?? stores.set(owner, owner.cache.store<StampPointBox>('edge')).get(owner)!;
  const frame = [stage.width, stage.height, stage.margin, stage.wrapPeriods.x, stage.wrapPeriods.y].join('/');
  const keyOf = (area: CompiledStampArea) => {
    const id = ids.get(area) ?? ids.set(area, ++next).get(area)!;
    return `${frame}/${id}`;
  };
  return {
    find(area: CompiledStampArea) {
      const key = keyOf(area), known = store.find(key, encoder);
      if (!known) return null;
      holds.push(store.hold(key)!);
      return { box: known.note, view: known.textures[0].createView() };
    },
    make(area: CompiledStampArea, box: StampPointBox) {
      const key = keyOf(area), held = store.take(key, encoder, [{
        width: box.w, height: box.h, layers: 1, format: STAMP_REGION_FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      }], box);
      holds.push(loaded => {
        held.release();
        if (!loaded) store.forget(key);
      });
      return held.entry.textures[0];
    },
  };
}
