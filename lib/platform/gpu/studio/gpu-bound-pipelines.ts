// gpu-bound-pipelines.ts: pipelines whose uniforms bind at a dynamic offset, and the bind groups they're bound by,
// made once per set of resources. A pass many times over with a fresh uniform each (a wet stage's ladder of strides, a
// sheet's every deposit) then makes no bind group but its first: a bind group made a pass cost more CPU than the pass.

import { gpuWgslEntryBindings, type GpuWgslBinding, type GpuWgslDynamicBindings } from '../models/gpu-wgsl-bindings.ts';

/** What these make pipelines and bind groups on: a device, or any narrower view of one that makes them. */
type GpuBindingDevice = Pick<GPUDevice, 'createShaderModule' | 'createBindGroupLayout' | 'createPipelineLayout' | 'createComputePipeline' | 'createRenderPipeline' | 'createBindGroup'>;


/** A pipeline, its group-0 layout, and the bindings that layout holds, each dynamic or not, in binding order. */
export type GpuBoundPipeline<P extends GPUComputePipeline | GPURenderPipeline> = {
  readonly pipeline: P; readonly layout: GPUBindGroupLayout; readonly bindings: readonly { readonly binding: number; readonly dynamic: boolean }[];
};
export type GpuBoundComputePipeline = GpuBoundPipeline<GPUComputePipeline>;
export type GpuBoundRenderPipeline = GpuBoundPipeline<GPURenderPipeline>;

const dynamicOf = (entry: GpuWgslBinding) => 'buffer' in entry && entry.buffer.hasDynamicOffset;

function boundLayout(device: GpuBindingDevice, entries: readonly GPUBindGroupLayoutEntry[]) {
  const layout = device.createBindGroupLayout({ entries: [...entries] });
  // SAFETY: each entry came from gpuWgslEntryBindings, whose entries are GpuWgslBindings with a visibility.
  return { layout, bindings: entries.map((entry) => ({ binding: entry.binding, dynamic: dynamicOf(entry as GpuWgslBinding) })) };
}

/**
 * `entryPoint` of `code` (compiled as `module`, when one module holds several) as a compute pipeline on `device`, laid
 * out by the bindings it reaches (gpuWgslEntryBindings), `dynamic`'s at a dynamic offset.
 */
export function createGpuBoundComputePipeline(
  device: GpuBindingDevice, { code, module = device.createShaderModule({ code }), entryPoint = 'run', dynamic, constants }: {
    code: string; module?: GPUShaderModule; entryPoint?: string; dynamic: GpuWgslDynamicBindings; constants?: Record<string, number>;
  },
): GpuBoundComputePipeline {
  const { layout, bindings } = boundLayout(device, gpuWgslEntryBindings(code, entryPoint, dynamic).map((entry) => Object.assign({ visibility: GPUShaderStage.COMPUTE }, entry)));
  const pipeline = device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint, ...(constants && { constants }) } });
  return { pipeline, layout, bindings };
}

/** The one `@stage` entry point in `code`, for a descriptor naming none. */
function soleEntryPoint(code: string, stage: 'vertex' | 'fragment') {
  const found = [...code.replaceAll(/\/\/[^\n]*/g, '').matchAll(new RegExp(String.raw`@${stage}\s+fn\s+(\w+)`, 'g'))].map(([, name]) => name);
  if (found.length !== 1) throw new Error(`gpu bound pipelines: name the ${stage} entry point; the module has ${found.length}`);
  return found[0];
}

/**
 * `descriptor` as a render pipeline on `device`, its module's `code` read for the bindings its vertex and fragment
 * entry points reach (gpuWgslEntryBindings), `dynamic`'s at a dynamic offset.
 */
export function createGpuBoundRenderPipeline(
  device: GpuBindingDevice, { code, dynamic, descriptor }: { code: string; dynamic: GpuWgslDynamicBindings; descriptor: Omit<GPURenderPipelineDescriptor, 'layout'> },
): GpuBoundRenderPipeline {
  const stages = [
    [GPUShaderStage.VERTEX, descriptor.vertex.entryPoint ?? soleEntryPoint(code, 'vertex')],
    ...(descriptor.fragment ? [[GPUShaderStage.FRAGMENT, descriptor.fragment.entryPoint ?? soleEntryPoint(code, 'fragment')] as const] : []),
  ] as const;
  const merged = new Map<number, GPUBindGroupLayoutEntry>();
  for (const [visibility, entryPoint] of stages) {
    for (const entry of gpuWgslEntryBindings(code, entryPoint, dynamic)) {
      const had = merged.get(entry.binding);
      merged.set(entry.binding, { ...entry, visibility: (had?.visibility ?? 0) | visibility });
    }
  }
  const { layout, bindings } = boundLayout(device, [...merged.values()].toSorted((a, b) => a.binding - b.binding));
  return { pipeline: device.createRenderPipeline({ ...descriptor, layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }) }), layout, bindings };
}

/** A resource to bind at a binding; none (null, false or undefined) for a binding the pipeline's layout doesn't hold. */
export type GpuBoundResource = GPUBindingResource | null | false | undefined;

/**
 * Bind groups made once per layout and set of resources. Its keys hold what they bind: `clear` lets them go, as the
 * textures they bind are replaced.
 */
export type GpuBindGroupCache = {
  /**
   * Binds group 0 for `bound` (its pipeline set already) on `pass` from `resources`, by binding: each binding its layout holds must have one, and the
   * rest are left out. A dynamic binding's buffer binds at the offset it names, which the bind group leaves out.
   */
  bind: (pass: GPUBindingCommandsMixin, bound: GpuBoundPipeline<GPUComputePipeline | GPURenderPipeline>, resources: Readonly<Record<number, GpuBoundResource>>) => void;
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

/** A node of the cache's tree: its layout's, then each binding's resource's key leads on, the last binding's to its group. */
type GpuBindNode = { readonly next: Map<number | string, GpuBindNode>; group?: GPUBindGroup };
const gpuBindNode = (): GpuBindNode => ({ next: new Map() });

/**
 * Bind groups kept at most: past it a cache starts over. A long-lived cache (a painting's renderer) meets textures that
 * come and go, and would otherwise keep a group for every one.
 */
const GPU_BIND_GROUPS_KEPT = 8192;

/** A bind group cache on `device`. */
export function createGpuBindGroupCache(device: GpuBindingDevice): GpuBindGroupCache {
  // A tree, not a joined string: a sheet binds tens of thousands of times, and a tree walk makes no string per binding.
  let made = gpuBindNode(), kept = 0;
  const step = (node: GpuBindNode, key: number | string) => {
    let next = node.next.get(key);
    if (!next) node.next.set(key, (next = gpuBindNode()));
    return next;
  };
  return {
    bind: (pass, { layout, bindings }, resources) => {
      const offsets: number[] = [], entries: GPUBindGroupEntry[] = [];
      let node = step(made, idOf(layout));
      for (const { binding, dynamic } of bindings) {
        const resource = resources[binding];
        if (!resource) throw new Error(`gpu bound pipelines: binding ${binding} has no resource; its layout reads it`);
        if (!('buffer' in resource)) {
          node = step(node, idOf(resource));
          entries.push({ binding, resource });
        } else if (dynamic) {
          // Its binding's size is the whole buffer's when not given, which only an offset of 0 leaves room for.
          if (resource.size === undefined && resource.offset) throw new Error(`gpu bound pipelines: binding ${binding} binds at offset ${resource.offset} at a dynamic offset, so it needs a size`);
          offsets.push(resource.offset ?? 0);
          node = step(node, `${idOf(resource.buffer)}+${resource.size ?? ''}`);
          entries.push({ binding, resource: { buffer: resource.buffer, ...(resource.size !== undefined && { size: resource.size }) } });
        } else {
          node = step(node, `${idOf(resource.buffer)}@${resource.offset ?? 0}+${resource.size ?? ''}`);
          entries.push({ binding, resource });
        }
      }
      if (!node.group) {
        node.group = device.createBindGroup({ layout, entries });
        if (++kept > GPU_BIND_GROUPS_KEPT) {
          made = gpuBindNode();
          kept = 0;
        }
      }
      pass.setBindGroup(0, node.group, offsets);
    },
    clear: () => {
      made = gpuBindNode();
      kept = 0;
    },
  };
}
