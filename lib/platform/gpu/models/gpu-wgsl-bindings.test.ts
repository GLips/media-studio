import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gpuWgslEntryBindings } from './gpu-wgsl-bindings.ts';

// Two entry points sharing a module, as a wet stage's flow does: each reads only what it reaches.
const MODULE = /* wgsl */ `
struct Pass { stride: u32 }
@group(0) @binding(0) var<uniform> u: Pass;
@group(0) @binding(1) var layer: texture_2d_array<f32>;
@group(0) @binding(2) var<storage, read> gate: array<u32, 1>;
@group(0) @binding(3) var moved: texture_storage_2d_array<rgba32float, write>;
@group(0) @binding(4) var<storage, read_write> sizing: array<u32, 2>;
@group(0) @binding(5) var counts: texture_2d<u32>;
// layer is named in a comment here, which reads nothing.
fn open() -> bool { return gate[0] != 0u; }
fn layerAt(p: vec2i) -> vec4f { return textureLoad(layer, p, 0, 0); }
// A local of a global's name hides it: this reads no counts.
fn scaled(counts: f32) -> f32 { let sizing = counts * 2.0; return sizing; }
@compute @workgroup_size(8, 8) fn spread(@builtin(global_invocation_id) id: vec3u) {
  if (!open()) { return; }
  textureStore(moved, vec2i(id.xy), 0, layerAt(vec2i(id.xy)) * scaled(f32(u.stride)));
}
@compute @workgroup_size(1) fn size() { sizing[0] = textureLoad(counts, vec2i(0), 0).x; }`;

test("an entry point's bindings are the globals it reaches through the functions it calls, as 'auto' finds them, a local of a global's name hiding it", () => {
  assert.deepEqual(gpuWgslEntryBindings(MODULE, 'spread', [0]), [
    { binding: 0, buffer: { type: 'uniform', hasDynamicOffset: true } },
    { binding: 1, texture: { sampleType: 'float', viewDimension: '2d-array', multisampled: false } },
    { binding: 2, buffer: { type: 'read-only-storage', hasDynamicOffset: false } },
    { binding: 3, storageTexture: { format: 'rgba32float', access: 'write-only', viewDimension: '2d-array' } },
  ]);
  assert.deepEqual(gpuWgslEntryBindings(MODULE, 'size'), [
    { binding: 4, buffer: { type: 'storage', hasDynamicOffset: false } },
    { binding: 5, texture: { sampleType: 'uint', viewDimension: '2d', multisampled: false } },
  ]);
});

test("'uniforms' binds each uniform the entry point reads at a dynamic offset, and a texture and sampler as filterable", () => {
  const code = /* wgsl */ `
struct Pass { at: vec2f }
@group(0) @binding(0) var<uniform> u: Pass;
@group(0) @binding(1) var tip: texture_2d<f32>;
@group(0) @binding(2) var linearClamp: sampler;
@group(0) @binding(3) var<uniform> paint: Pass;
fn sampled(t: texture_2d<f32>, s: sampler) -> vec4f { return textureSampleLevel(t, s, u.at, 0.0); }
@fragment fn cover() -> @location(0) vec4f { return sampled(tip, linearClamp) * paint.at.x; }`;
  assert.deepEqual(gpuWgslEntryBindings(code, 'cover', ['uniforms']), [
    { binding: 0, buffer: { type: 'uniform', hasDynamicOffset: true } },
    { binding: 1, texture: { sampleType: 'float', viewDimension: '2d', multisampled: false } },
    { binding: 2, sampler: { type: 'filtering' } },
    { binding: 3, buffer: { type: 'uniform', hasDynamicOffset: true } },
  ]);
});
