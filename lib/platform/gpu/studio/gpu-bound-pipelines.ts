// gpu-bound-pipelines.ts: compute pipelines whose uniform binds at a dynamic offset, and the bind groups they're
// bound by, made once per set of resources. A pass many times over with a fresh uniform each (a wet stage's ladder of
// strides, its films in turn) then makes no bind group but its first: a bind group made a dispatch cost a wet frame
// more CPU than its dispatches did.

import { gpuWgslEntryBindings } from '../models/gpu-wgsl-bindings.ts';

/** What these make pipelines and bind groups on: a device, or any narrower view of one that makes them. */
type GpuBindingDevice = Pick<GPUDevice, 'createShaderModule' | 'createBindGroupLayout' | 'createPipelineLayout' | 'createComputePipeline' | 'createBindGroup'>;

/** A compute pipeline and its group-0 layout, explicit so its uniform may bind at a dynamic offset. */
export type GpuBoundComputePipeline = { readonly pipeline: GPUComputePipeline; readonly layout: GPUBindGroupLayout };

/**
 * `entryPoint` of `code` (compiled as `module`, when one module holds several) as a compute pipeline on `device`, laid
 * out as 'auto' would but with `dynamic`'s bindings at a dynamic offset.
 */
export function createGpuBoundComputePipeline(
  device: GpuBindingDevice, { code, module = device.createShaderModule({ code }), entryPoint = 'run', dynamic }: { code: string; module?: GPUShaderModule; entryPoint?: string; dynamic: readonly number[] },
): GpuBoundComputePipeline {
  const entries: GPUBindGroupLayoutEntry[] = gpuWgslEntryBindings(code, entryPoint, dynamic).map((entry) => Object.assign({ visibility: GPUShaderStage.COMPUTE }, entry));
  const layout = device.createBindGroupLayout({ entries });
  return { pipeline: device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint } }), layout };
}

/**
 * Bind groups made once per layout and set of resources. Its keys hold what they bind: `clear` lets them go, as the
 * textures they bind are replaced.
 */
export type GpuBindGroupCache = {
  /** A bind group of `layout` binding each of `resources` at its binding: a buffer binding keyed by its buffer, offset and size. */
  of: (layout: GPUBindGroupLayout, resources: Readonly<Record<number, GPUBindingResource>>) => GPUBindGroup;
  clear: () => void;
};

/** What a bind group's key names by identity: a layout, a buffer, or a resource bound as itself. */
type GpuBindKeyed = GPUBindGroupLayout | GPUBuffer | Exclude<GPUBindingResource, GPUBufferBinding>;

const ids = new WeakMap<GpuBindKeyed, number>();
let nextId = 0;
/** A stable number for `keyed`, for as long as it lives. */
function idOf(keyed: GpuBindKeyed) {
  let id = ids.get(keyed);
  if (id === undefined) ids.set(keyed, (id = nextId++));
  return id;
}

/** A bind group cache on `device`. */
export function createGpuBindGroupCache(device: GpuBindingDevice): GpuBindGroupCache {
  const made = new Map<string, GPUBindGroup>();
  return {
    of: (layout, resources) => {
      const entries = Object.entries(resources);
      const key = `${idOf(layout)}|${entries.map(([binding, resource]) => {
        if ('buffer' in resource) return `${binding}:${idOf(resource.buffer)}@${resource.offset ?? 0}+${resource.size ?? ''}`;
        return `${binding}:${idOf(resource)}`;
      }).join('|')}`;
      let group = made.get(key);
      if (!group) {
        group = device.createBindGroup({ layout, entries: entries.map(([binding, resource]) => ({ binding: Number(binding), resource })) });
        made.set(key, group);
      }
      return group;
    },
    clear: () => made.clear(),
  };
}
