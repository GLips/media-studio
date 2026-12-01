// stamp-wet-transport.ts: the wet stages' shared transport (models/stamp-wet-transport.ts has the law), box-local. A
// stage supplies the paper (rg: wet, open). `ways` finds the way from each pixel a stride on along x (rg) and y (ba):
// the driest, least open paper on it. `spread` trades linearly along one axis through those ways, every layer of a
// texture array at once. Flow builds the ways and trades paint by its own law; bloom and rim run whole spreads.
//
// A spread G is its levels' passes, x then y; each pass is symmetric (a pair trades through one way), so the same
// passes reversed are exactly Gᵀ, which lets a stage scatter conserving exactly (docs/brush-engine.md, "The
// transport").

import { STAMP_WET_TRANSPORT_WGSL, stampWetTransportStrides } from '../models/stamp-wet-transport.ts';
import { gpuUniformLayout, gpuUniformWriter, type GpuUniformViews } from '#lib/platform/gpu/models/gpu-uniform-layout.ts';
import { createGpuBindGroupCache, createGpuBoundComputePipeline, type GpuBoundComputePipeline } from '#lib/platform/gpu/studio/gpu-bound-pipelines.ts';
import type { StampPaintDevice } from './stamp-paint-gpu.ts';
import { STAMP_UNIFORM_SLOT, type StampUniformArena } from './stamp-uniform-arena.ts';

/** The square workgroup every wet stage's WGSL declares, which their shared dispatch sizes its dispatches by. */
export const STAMP_WET_WORKGROUP = 8;
const WORKGROUP = STAMP_WET_WORKGROUP;

/** One pass over a box `extent`: its stride; for ways, the last level's (0: built from the paper); for a spread, the variance below it, the axis (0 x, 1 y) and its sigma. */
const TRANSPORT_PASS = gpuUniformLayout('TransportPass', [
  ['extent', 'vec2u'], ['stride', 'u32'], ['lastStride', 'u32'], ['before', 'f32'], ['axis', 'u32'], ['sigma', 'f32'],
]);

/**
 * One pass of a ladder: its ways (from the last level's, or with `lastStride` 0 from the paper over the whole stride),
 * or a spread along `axis`.
 */
export type StampWetTransportPass = { kind: 'ways'; stride: number; lastStride: number } | { kind: 'spread'; stride: number; before: number; axis: 0 | 1 };

/**
 * The passes of a spread `sigma` px wide, forward (G) or transposed (Gᵀ). Transposed, a level's ways come straight
 * from the paper, a stride at a time: a narrower stride's ways can't be found from a wider one's, and keeping every
 * level's would cost a texture a level.
 */
export function stampWetSpreadPasses(sigma: number, order: 'forward' | 'transposed'): StampWetTransportPass[] {
  const strides = stampWetTransportStrides(sigma);
  if (order === 'forward') {
    return strides.flatMap(({ stride, before }, level): StampWetTransportPass[] => [
      { kind: 'ways', stride, lastStride: level ? strides[level - 1].stride : 0 },
      { kind: 'spread', stride, before, axis: 0 }, { kind: 'spread', stride, before, axis: 1 },
    ]);
  }
  return strides.toReversed().flatMap(({ stride, before }): StampWetTransportPass[] => [
    { kind: 'ways', stride, lastStride: 0 }, { kind: 'spread', stride, before, axis: 1 }, { kind: 'spread', stride, before, axis: 0 },
  ]);
}

/** Writes `pass`, over a box `extent` and as part of a spread `sigma` wide, into a slot's `views`. */
export function putStampWetTransportSlot(views: GpuUniformViews, extent: { w: number; h: number }, sigma: number, pass: StampWetTransportPass) {
  const put = gpuUniformWriter(TRANSPORT_PASS, views);
  put('extent', [extent.w, extent.h]);
  put('stride', pass.stride);
  put('lastStride', pass.kind === 'ways' ? pass.lastStride : 0);
  put('before', pass.kind === 'spread' ? pass.before : 0);
  put('axis', pass.kind === 'spread' ? pass.axis : 0);
  put('sigma', sigma);
}

const PRELUDE = /* wgsl */ `
${TRANSPORT_PASS.wgsl}
@group(0) @binding(0) var<uniform> t: TransportPass;
@group(0) @binding(4) var<storage, read> gate: array<u32, 1>;
fn inBox(q: vec2i) -> bool { return all(q >= vec2i(0)) && all(q < vec2i(t.extent)); }
// The invocation's texel, or none past the box or with the gate shut.
fn passTexel(id: vec3u) -> bool { return gate[0] != 0u && all(id.xy < t.extent); }
`;

// Each pixel's way a stride on: from the last stride's way from it and from the pixel that far short of this stride's
// end, which overlap as each stride is at most twice the last; with no last, the paper's least over the stride. A
// minimum is exact, so both give the same way.
const WAYS_WGSL = /* wgsl */ `${PRELUDE}
@group(0) @binding(1) var paper: texture_2d<f32>;
@group(0) @binding(2) var lastPath: texture_2d<f32>;
@group(0) @binding(3) var pathOut: texture_storage_2d<rgba16float, write>;
fn paperAt(q: vec2i) -> vec2f { return select(vec2f(0.0), textureLoad(paper, q, 0).xy, inBox(q)); }
fn lastPathAt(q: vec2i) -> vec4f { return select(vec4f(0.0), textureLoad(lastPath, q, 0), inBox(q)); }
@compute @workgroup_size(${WORKGROUP}, ${WORKGROUP}) fn run(@builtin(global_invocation_id) id: vec3u) {
  if (!passTexel(id)) { return; }
  let q = vec2i(id.xy);
  var way: vec4f;
  if (t.lastStride == 0u) {
    let here = paperAt(q);
    var x = here;
    var y = here;
    for (var i = 1; i <= i32(t.stride); i++) {
      x = min(x, paperAt(q + vec2i(i, 0)));
      y = min(y, paperAt(q + vec2i(0, i)));
    }
    way = vec4f(x, y);
  } else {
    let rest = i32(t.stride - t.lastStride);
    way = min(lastPathAt(q), vec4f(lastPathAt(q + vec2i(rest, 0)).xy, lastPathAt(q + vec2i(0, rest)).zw));
  }
  textureStore(pathOut, id.xy, way);
}`;

// Each pixel's trade with the pixels a stride either side along the pass's axis, through the way between, in full
// floats: a dozen half-float stores would lose a tenth of a percent.
const spreadWgsl = (layers: number) => /* wgsl */ `${PRELUDE}
${STAMP_WET_TRANSPORT_WGSL}
@group(0) @binding(1) var path: texture_2d<f32>;
@group(0) @binding(2) var values: texture_2d_array<f32>;
@group(0) @binding(3) var spreadOut: texture_storage_2d_array<rgba32float, write>;
fn pathAt(q: vec2i) -> vec4f { return select(vec4f(0.0), textureLoad(path, q, 0), inBox(q)); }
@compute @workgroup_size(${WORKGROUP}, ${WORKGROUP}) fn run(@builtin(global_invocation_id) id: vec3u) {
  if (!passTexel(id)) { return; }
  let q = vec2i(id.xy);
  let along = select(vec2i(0, 1), vec2i(1, 0), t.axis == 0u);
  let partners = array<vec2i, 2>(q - along * i32(t.stride), q + along * i32(t.stride));
  // Each pair's way starts at its first pixel, so both of the pair read the same one.
  let ways = array<vec4f, 2>(pathAt(partners[0]), pathAt(q));
  var k = array<f32, 2>(0.0, 0.0);
  for (var i = 0; i < 2; i++) {
    if (!inBox(partners[i])) { continue; }
    let way = select(ways[i].zw, ways[i].xy, t.axis == 0u);
    k[i] = transportConductance(t.sigma, f32(t.stride), t.before, way.x, way.y);
  }
  for (var l = 0; l < ${layers}; l++) {
    let here = textureLoad(values, q, l, 0);
    var now = here;
    for (var i = 0; i < 2; i++) {
      if (k[i] > 0.0) { now += k[i] * (textureLoad(values, partners[i], l, 0) - here); }
    }
    textureStore(spreadOut, q, l, now);
  }
}`;

/**
 * How a wet stage runs its passes: each with a uniform slot of the arena its drawing's work takes them from, bound at
 * binding 0 at a dynamic offset, so a pass's bind group is made once for the resources it binds, not every dispatch.
 */
export type StampWetDispatch = {
  /** `entryPoint` of `code` (of `module`, when one holds several), its uniform at binding 0 bound dynamically. */
  pipeline: (code: string, entryPoint?: string, module?: GPUShaderModule) => GpuBoundComputePipeline;
  /** A zeroed uniform slot filled by `fill`, valid until the work that binds it is submitted. */
  slot: StampUniformArena['slot'];
  /**
   * `pipeline` dispatched in `pass` over `w` × `h` invocations, `uniform` at binding 0 and each of `resources` at its
   * binding. A stage's encode runs all its dispatches in one pass: a pass each cost Metal more between them than
   * the dispatches took.
   */
  run: (pass: GPUComputePassEncoder, pipeline: GpuBoundComputePipeline, uniform: GPUBufferBinding, resources: Readonly<Record<number, GPUBindingResource>>, size: { w: number; h: number }) => void;
  /** Lets the bind groups made go: once the textures they bind are replaced. */
  forget: () => void;
  /** The transport's pipelines, on the stage's device. */
  transport: StampWetTransportPipelines;
};

/** A dispatch for a wet stage on `device`, its uniforms from `arena`, workgroups STAMP_WET_WORKGROUP square. */
export function createStampWetDispatch(device: StampPaintDevice, arena: StampUniformArena): StampWetDispatch {
  const groups = createGpuBindGroupCache(device);
  return {
    pipeline: (code, entryPoint = 'run', module) => createGpuBoundComputePipeline(device, { code, module, entryPoint, dynamic: [0] }),
    slot: arena.slot,
    run: (pass, { pipeline, layout }, uniform, resources, { w, h }) => {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, groups.of(layout, { ...resources, 0: { buffer: uniform.buffer, size: STAMP_UNIFORM_SLOT } }), [uniform.offset ?? 0]);
      pass.dispatchWorkgroups(Math.ceil(w / WORKGROUP), Math.ceil(h / WORKGROUP));
    },
    forget: groups.clear,
    transport: stampWetTransportPipelines(device),
  };
}

/** The transport's pipelines on a device: ways, and a spread per layer count. */
export type StampWetTransportPipelines = { ways: GpuBoundComputePipeline; spread: (layers: number) => GpuBoundComputePipeline };

const compiled = new WeakMap<StampPaintDevice, StampWetTransportPipelines>();
/** The transport's pipelines on `device`, compiled once for every stage that runs it. */
export function stampWetTransportPipelines(device: StampPaintDevice): StampWetTransportPipelines {
  const found = compiled.get(device);
  if (found) return found;
  const compile = (code: string) => createGpuBoundComputePipeline(device, { code, dynamic: [0] });
  const spreads = new Map<number, GpuBoundComputePipeline>();
  const made: StampWetTransportPipelines = {
    ways: compile(WAYS_WGSL),
    spread: (layers) => {
      let pipeline = spreads.get(layers);
      if (!pipeline) {
        pipeline = compile(spreadWgsl(layers));
        spreads.set(layers, pipeline);
      }
      return pipeline;
    },
  };
  compiled.set(device, made);
  return made;
}

/**
 * Where a spread works, box-local: the paper (rg: wet, open), two textures its ways take turns in (rgba16float), and
 * two rgba32float arrays its values take turns in, as many layers as the most a spread carries.
 */
export type StampWetSpreadTextures = { paper: GPUTextureView; paths: readonly [GPUTextureView, GPUTextureView]; values: readonly [GPUTextureView, GPUTextureView] };

/** A spread a stage runs: how wide, which way, how many layers of `values` it carries, and which holds them (in and out). */
export type StampWetSpread = { sigma: number; order: 'forward' | 'transposed'; layers: number; from: 0 | 1 };

/**
 * A gate: one u32 in a storage buffer, which a stage's sizing pass writes on the GPU. Every pass bound to it returns
 * at once while it's 0, so a bloom or rim the paper doesn't call for costs near nothing.
 */
export type StampWetTransportGate = GPUBuffer;

/** A gate for whether a stage's passes run, shut until its sizing pass opens it. */
export const stampWetTransportGate = (device: StampPaintDevice): StampWetTransportGate => device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE });

const opened = new WeakMap<StampPaintDevice, StampWetTransportGate>();
/** A gate always open on `device`, for a stage whose passes always run. */
export function stampWetTransportOpenGate(device: StampPaintDevice): StampWetTransportGate {
  let gate = opened.get(device);
  if (!gate) {
    gate = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE, mappedAtCreation: true });
    new Uint32Array(gate.getMappedRange())[0] = 1;
    gate.unmap();
    opened.set(device, gate);
  }
  return gate;
}

/**
 * Runs `spread` in `pass` over a box `box` big, bound to `textures`, each dispatch behind `gate`: it ends where it
 * starts, in values[from]. Gated dispatches run whole rather than indirectly: indirect dispatches whose counts the
 * GPU wrote cost a first bloom several hundred ms on Metal.
 */
export function encodeStampWetSpread(
  pass: GPUComputePassEncoder, dispatch: StampWetDispatch, { sigma, order, layers, from }: StampWetSpread,
  { paper, paths, values }: StampWetSpreadTextures, gate: StampWetTransportGate, box: { w: number; h: number },
) {
  const open = { buffer: gate };
  let level = 0, path = paths[0];
  for (const step of stampWetSpreadPasses(sigma, order)) {
    const uniform = dispatch.slot((views) => putStampWetTransportSlot(views, box, sigma, step));
    if (step.kind === 'ways') {
      // Built from the last level's, the two path textures taking turns; straight from the paper, either serves.
      const [last, next] = level++ % 2 ? [paths[0], paths[1]] : [paths[1], paths[0]];
      path = next;
      dispatch.run(pass, dispatch.transport.ways, uniform, { 1: paper, 2: last, 3: next, 4: open }, box);
      continue;
    }
    // The level's first axis moves the values out of values[from], its second back.
    const first = (step.axis === 0) === (order === 'forward');
    const [source, target] = first ? [values[from], values[1 - from]] : [values[1 - from], values[from]];
    dispatch.run(pass, dispatch.transport.spread(layers), uniform, { 1: path, 2: source, 3: target, 4: open }, box);
  }
}
