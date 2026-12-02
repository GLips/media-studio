// stamp-paint-gpu-owner.ts: a studio device owner (gpu-device-owner.ts) with everything on it that outlasts a
// painting: the images, each tip's mip levels (made on the CPU, stamp-tip-levels.ts), modules, pipelines and samplers,
// and the GPU cache (stamp-paint-gpu-cache.ts), whose one budget every painting and output on the device shares, the
// targets passes paint in among its entries. Outputs (stamp-paint-surface.ts) and three.js (the owner's one renderer)
// render on it too.
//
// A painting's buffers and textures go in a scope (StampPaintGpuScope) freed with it, and the targets it holds
// across encoders are held by it.

import type { StampBrushAsset } from '#lib/paint/brush/models/stamp-brush.ts';
import { stampTipLevels, type StampTipLevels } from '#lib/paint/brush/models/stamp-tip-levels.ts';
import { stampPaintGpuCache, type StampPaintGpuCache } from './stamp-paint-gpu-cache.ts';
import { createGpuDeviceOwner, type GpuDeviceOwner } from '#lib/platform/gpu/studio/gpu-device-owner.ts';
import {
  decodeStampTipBitmap, fetchStampPaintBitmaps, type StampPaintDevice, type StampPaintImage, uploadStampPaintBitmaps, uploadStampTipLevels,
} from './stamp-paint-gpu.ts';

/** What a pass asks of a target: `size` its width and height, and its array layers for an array; its format and usage. */
export type StampPaintTargetRequest = {
  readonly size: readonly [number, number] | readonly [number, number, number];
  readonly format: GPUTextureFormat;
  readonly usage: GPUTextureUsageFlags;
};

/** What a scope frees: what was made through `device`, by `destroy`. */
type StampPaintGpuOwned = { device: StampPaintDevice; destroy: () => void };

/**
 * A painting's share of a device: what it makes through `device` is destroyed by `destroy`, and each target it takes
 * (the owner's, by `name` and `shape`) is held from eviction until then, for work across encoders. `encoder` is the
 * one open as a target is first taken, null at a load.
 */
export type StampPaintGpuScope = StampPaintGpuOwned & { target: (name: string, shape: StampPaintTargetRequest, encoder: GPUCommandEncoder | null) => GPUTexture };

export type StampPaintGpuOwner = GpuDeviceOwner & {
  /**
   * The device as a painting reads it: modules, pipelines and samplers come from caches keyed by their descriptors;
   * a buffer or texture made through it lasts until the owner is disposed.
   */
  device: StampPaintDevice;
  /** A new scope for one painting's buffers and textures. */
  scope: () => StampPaintGpuScope;
  /**
   * Each image at its asset, fetched once a device: a tip (or a tip's contact) by its red channel, its mip levels made
   * on the CPU; a grain by its red channel and the paper's photograph in colour, mipmapped on the GPU.
   */
  images: (assets: readonly { asset: StampBrushAsset; kind: StampPaintImageKind }[]) => Promise<StampPaintImage[]>;
  /** A tip drawn in memory under `key` (a bristle tip at a diameter), its levels made and uploaded the first time it's asked for. */
  drawnImage: (key: string, draw: () => { size: number; pixels: Uint8Array }) => StampPaintImage;
  /** The mip levels `tip` was uploaded with: a tip's from `images` or `drawnImage`. */
  tipLevels: (tip: StampPaintImage) => StampTipLevels;
  /** What the device holds between frames, under one budget: films, pictures, pictures blurred, checkpoints, targets. */
  cache: StampPaintGpuCache;
  /**
   * The texture for role `name` as `shape` asks, used by `encoder`'s frame: one a role and shape, cached under the
   * budget. Scratch, whatever it holds: a pass reading what it last wrote keeps a store of its own; work spanning
   * encoders takes a scope's.
   */
  target: (name: string, shape: StampPaintTargetRequest, encoder: GPUCommandEncoder) => GPUTexture;
  /** A 1 × 1 texture of `format`, never written (zeros): what a pass binds where it reads nothing. One a format, for the owner's life. */
  blank: (format: GPUTextureFormat) => GPUTexture;
  /** The bytes written and images copied to the device's queue since the owner was made, three.js's too: a cost report counts the change. */
  uploaded: () => number;
  /** Frees all it holds, then the device and its three.js renderer; dispose what else draws on it first. */
  dispose: () => void;
};

/** What an image is to a painting: a tip, read on the CPU too; a grain, tiled; or the paper's photograph, in colour. */
export type StampPaintImageKind = 'tip' | 'grain' | 'photograph';

const assetKey = ({ style, pack, file }: StampBrushAsset) => `${style}/${pack}/${file}`;

/** A field of a pipeline's or sampler's descriptor, as JSON.stringify walks it. */
type StampDescriptorValue = GPUShaderModule | GPUPipelineLayout | string | number | boolean | null | undefined | readonly StampDescriptorValue[] | { [field: string]: StampDescriptorValue };

/** An owner of a new device, fetching each image from `imageUrl`. */
export async function createStampPaintGpuOwner(imageUrl: (asset: StampBrushAsset) => string): Promise<StampPaintGpuOwner> {
  const base = await createGpuDeviceOwner(), { webgpu, checked, releaseQueueWork: releaseHeld } = base;
  // Work held back (GpuDeviceOwner's holdQueueWork) is released by anything else reaching the queue, a buffer's map or
  // a buffer's or texture's destroy.
  const queueWritten = countStampQueueWrites(webgpu.queue, releaseHeld);
  // Everything the owner makes, freed on dispose.
  const ownGpu = stampPaintGpuScope(cachingStampPaintDevice(webgpu, releaseHeld));
  const { device } = ownGpu;
  const images = new Map<string, Promise<StampPaintImage>>();
  const drawn = new Map<string, StampPaintImage>();
  const levels = new Map<StampPaintImage, StampTipLevels>();
  const blanks = new Map<GPUTextureFormat, GPUTexture>();
  const cache = stampPaintGpuCache(device), targets = cache.store<null>('target');
  const tipImage = (tipLevels: StampTipLevels) => {
    const image = uploadStampTipLevels(device, tipLevels);
    levels.set(image, tipLevels);
    return image;
  };

  return {
    ...base, device, cache,
    scope: () => {
      const owned = stampPaintGpuScope(device), taken = new Map<string, { texture: GPUTexture; release: () => void }>();
      return {
        device: owned.device,
        target: (name, shape, encoder) => {
          const key = stampPaintTargetKey(name, shape);
          let held = taken.get(key);
          if (!held) {
            const { entry, release } = targets.take(key, encoder, [stampPaintTargetTexture(shape)], null);
            taken.set(key, (held = { texture: entry.textures[0], release }));
          }
          return held.texture;
        },
        destroy: () => {
          for (const { release } of taken.values()) release();
          taken.clear();
          owned.destroy();
        },
      };
    },
    images: (wanted) => {
      const missing = wanted.filter(({ asset, kind }) => !images.has(`${kind}|${assetKey(asset)}`));
      if (missing.length) {
        const bitmaps = fetchStampPaintBitmaps(missing.map(({ asset }) => imageUrl(asset)));
        const uploaded = bitmaps.then((fetched) => {
          // Decoded before the check, which mustn't await; the tips' levels made with it.
          const tipLevelsOf = new Map(fetched.flatMap((bitmap, i) => (missing[i].kind === 'tip' ? [[i, stampTipLevels(decodeStampTipBitmap(bitmap))] as const] : [])));
          return checked('loading the brushes\' images onto the GPU', () => {
            const textured = uploadStampPaintBitmaps(device, fetched.flatMap((bitmap, i) => (tipLevelsOf.has(i) ? [] : [{ bitmap, channels: missing[i].kind === 'photograph' ? 'colour' as const : 'red' as const }])));
            return fetched.map((_, i) => {
              const tip = tipLevelsOf.get(i);
              return tip ? tipImage(tip) : textured.shift()!;
            });
          });
        });
        missing.forEach(({ asset, kind }, i) => images.set(`${kind}|${assetKey(asset)}`, uploaded.then((made) => made[i])));
      }
      return Promise.all(wanted.map(({ asset, kind }) => images.get(`${kind}|${assetKey(asset)}`)!));
    },
    drawnImage: (key, draw) => {
      let image = drawn.get(key);
      if (!image) {
        const { size, pixels } = draw();
        image = tipImage(stampTipLevels({ width: size, height: size, pixels }));
        drawn.set(key, image);
      }
      return image;
    },
    tipLevels: (tip) => levels.get(tip)!,
    target: (name, shape, encoder) => {
      const key = stampPaintTargetKey(name, shape);
      return (targets.find(key, encoder) ?? targets.make(key, encoder, [stampPaintTargetTexture(shape)], null)).textures[0];
    },
    blank: (format) => cached(blanks, format, () => device.createTexture({ size: [1, 1], format, usage: GPUTextureUsage.TEXTURE_BINDING })),
    uploaded: queueWritten,
    dispose: () => {
      cache.dispose();
      ownGpu.destroy();
      base.dispose();
    },
  };
}

/** A typed array: a buffer write counts its offset and size in its elements, not bytes. */
type StampTypedArray = ArrayBufferView & { readonly BYTES_PER_ELEMENT: number };

/** Whether `data` is a typed array: every view but a DataView is one. */
function isStampTypedArray(data: AllowSharedBufferSource): data is StampTypedArray {
  return ArrayBuffer.isView(data) && !(data instanceof DataView);
}

/** The bytes a buffer write sends: `size` elements of `data` (all past `dataOffset` when left out), bytes for a raw buffer. */
function stampBufferWriteBytes(data: AllowSharedBufferSource, dataOffset = 0, size?: number): number {
  const element = isStampTypedArray(data) ? data.BYTES_PER_ELEMENT : 1;
  return (size ?? data.byteLength / element - dataOffset) * element;
}

/** `size`'s texel count, as a copy or write reads it: width, height and layers, a missing one 1. */
function stampExtentTexels(size: GPUExtent3D | Iterable<GPUIntegerCoordinate>): number {
  const [width, height = 1, layers = 1] = Array.isArray(size) || !('width' in size) ? [...size] : [size.width, size.height, size.depthOrArrayLayers];
  return width * height * layers;
}

/**
 * Counts the bytes each buffer and texture write and image copy on `queue` sends, three.js's too, returning the
 * running total: own properties shadowing the prototype's methods, as a scope's `destroy` does. An image copy counts
 * 4 bytes a texel, the decoded RGBA it arrives as, whatever format it lands in.
 */
function countStampQueueWrites(queue: GPUQueue, releaseHeld: () => void): () => number {
  let bytes = 0;
  const writeBuffer = queue.writeBuffer.bind(queue), writeTexture = queue.writeTexture.bind(queue), copyImage = queue.copyExternalImageToTexture.bind(queue);
  const submit = queue.submit.bind(queue), onSubmittedWorkDone = queue.onSubmittedWorkDone.bind(queue);
  queue.writeBuffer = (buffer: GPUBuffer, offset: GPUSize64, data: AllowSharedBufferSource, dataOffset?: GPUSize64, size?: GPUSize64) => {
    releaseHeld();
    bytes += stampBufferWriteBytes(data, dataOffset, size);
    writeBuffer(buffer, offset, data, dataOffset, size);
  };
  queue.writeTexture = (destination: GPUTexelCopyTextureInfo, data: AllowSharedBufferSource, layout: GPUTexelCopyBufferLayout, size: GPUExtent3D | Iterable<GPUIntegerCoordinate>) => {
    releaseHeld();
    bytes += data.byteLength - (layout.offset ?? 0);
    writeTexture(destination, data, layout, Array.isArray(size) || 'width' in size ? size : [...size]);
  };
  queue.copyExternalImageToTexture = (source: GPUCopyExternalImageSourceInfo, destination: GPUCopyExternalImageDestInfo, size: GPUExtent3D | Iterable<GPUIntegerCoordinate>) => {
    releaseHeld();
    const extent = Array.isArray(size) || 'width' in size ? size : [...size];
    bytes += 4 * stampExtentTexels(extent);
    copyImage(source, destination, extent);
  };
  queue.submit = (commands: Iterable<GPUCommandBuffer>) => {
    releaseHeld();
    submit(commands);
  };
  queue.onSubmittedWorkDone = () => {
    releaseHeld();
    return onSubmittedWorkDone();
  };
  return () => bytes;
}

/** `resource` releasing held work (StampPaintGpuOwner's holdQueueWork) before it's destroyed, and a buffer before it maps. */
function releasingHeldFirst<T extends GPUBuffer | GPUTexture>(resource: T, releaseHeld: () => void): T {
  // Own properties shadowing the prototype's methods, as a scope's `destroy` does: WebGPU never calls them.
  const destroy = resource.destroy.bind(resource);
  resource.destroy = () => {
    releaseHeld();
    destroy();
  };
  if ('mapAsync' in resource) {
    const mapAsync = resource.mapAsync.bind(resource);
    resource.mapAsync = (mode: GPUMapModeFlags, offset?: GPUSize64, size?: GPUSize64) => {
      releaseHeld();
      return mapAsync(mode, offset, size);
    };
  }
  return resource;
}

/**
 * `raw` with its shader modules cached by code, and its layouts, pipelines and samplers by descriptor: a painting's
 * pipelines hang on its palette (the pigment compositor's WGSL), so paintings alike share theirs.
 */
function cachingStampPaintDevice(raw: GPUDevice, releaseHeld: () => void): StampPaintDevice {
  const modules = new Map<string, GPUShaderModule>(), moduleIds = new Map<GPUShaderModule, number>();
  const computes = new Map<string, GPUComputePipeline>(), renders = new Map<string, GPURenderPipeline>(), samplers = new Map<string, GPUSampler>();
  const groupLayouts = new Map<string, GPUBindGroupLayout>(), pipelineLayouts = new Map<string, GPUPipelineLayout>();
  const layoutIds = new Map<GPUBindGroupLayout | GPUPipelineLayout, number>();
  const withId = <T extends GPUBindGroupLayout | GPUPipelineLayout>(made: T) => {
    if (!layoutIds.has(made)) layoutIds.set(made, layoutIds.size);
    return made;
  };
  // A module or layout stands in a key by its place in the cache: as JSON, every one reads `{}`.
  const keyOf = (descriptor: GPUComputePipelineDescriptor | GPURenderPipelineDescriptor | GPUSamplerDescriptor) =>
    JSON.stringify(descriptor, (_key, value: StampDescriptorValue) => {
      if (value instanceof GPUShaderModule) return `module ${moduleIds.get(value)}`;
      if (value instanceof GPUPipelineLayout) return `layout ${layoutIds.get(value)}`;
      return value;
    });
  return {
    limits: raw.limits, queue: raw.queue,
    createBuffer: (descriptor) => releasingHeldFirst(raw.createBuffer(descriptor), releaseHeld),
    createTexture: (descriptor) => releasingHeldFirst(raw.createTexture(descriptor), releaseHeld),
    createBindGroup: (descriptor) => raw.createBindGroup(descriptor),
    createBindGroupLayout: (descriptor) => cached(groupLayouts, JSON.stringify(descriptor), () => withId(raw.createBindGroupLayout(descriptor))),
    createPipelineLayout: (descriptor) => {
      const key = [...descriptor.bindGroupLayouts].map((layout) => (layout ? layoutIds.get(layout) : 'none')).join(' ');
      return cached(pipelineLayouts, key, () => withId(raw.createPipelineLayout(descriptor)));
    },
    createCommandEncoder: (descriptor) => raw.createCommandEncoder(descriptor),
    createShaderModule: (descriptor) => {
      let module = modules.get(descriptor.code);
      if (!module) {
        module = raw.createShaderModule(descriptor);
        modules.set(descriptor.code, module);
        moduleIds.set(module, moduleIds.size);
      }
      return module;
    },
    createComputePipeline: (descriptor) => cached(computes, keyOf(descriptor), () => raw.createComputePipeline(descriptor)),
    createRenderPipeline: (descriptor) => cached(renders, keyOf(descriptor), () => raw.createRenderPipeline(descriptor)),
    createSampler: (descriptor) => cached(samplers, keyOf(descriptor ?? {}), () => raw.createSampler(descriptor)),
  };
}

/** A target's key in the cache: its role and shape. */
const stampPaintTargetKey = (name: string, { size, format, usage }: StampPaintTargetRequest) => `${name}|${size.join('x')}|${format}|${usage}`;

/** The texture a target shaped `shape` is made as. */
const stampPaintTargetTexture = ({ size: [width, height, layers = 1], format, usage }: StampPaintTargetRequest) => ({ width, height, layers, format, usage });

/** `made`'s entry under `key`, made by `make` the first time. */
function cached<K, T>(made: Map<K, T>, key: K, make: () => T): T {
  let found = made.get(key);
  if (!found) {
    found = make();
    made.set(key, found);
  }
  return found;
}

/**
 * `device` keeping every buffer and texture made through it, to destroy them together. One destroyed sooner (a boil
 * epoch's evicted bank) leaves the scope then, so a long scene's scope holds only what's live.
 */
function stampPaintGpuScope(device: StampPaintDevice): StampPaintGpuOwned {
  const owned = new Set<{ destroy: () => void }>();
  const own = <T extends { destroy: () => void }>(resource: T) => {
    owned.add(resource);
    const destroy = resource.destroy.bind(resource);
    // An own property shadowing the prototype's method: WebGPU never calls it, only our code does.
    resource.destroy = () => {
      owned.delete(resource);
      destroy();
    };
    return resource;
  };
  return {
    device: { ...device, createBuffer: (descriptor) => own(device.createBuffer(descriptor)), createTexture: (descriptor) => own(device.createTexture(descriptor)) },
    destroy: () => {
      // Each destroy deletes its resource from `owned`, which a Set's iteration allows.
      for (const resource of owned) resource.destroy();
    },
  };
}
