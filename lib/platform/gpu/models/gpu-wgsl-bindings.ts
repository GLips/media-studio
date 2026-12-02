// gpu-wgsl-bindings.ts: the group-0 bindings a WGSL entry point reads, as WebGPU's 'auto' layout would find them, so
// a pipeline can be made with an explicit layout whose uniforms bind at a dynamic offset: one bind group then serves
// every pass that differs only in its uniform slots.
//
// Only the globals the entry point reaches through the functions it calls. A local hides a global of its name through
// its whole function, not just its block: reading that global elsewhere in it fails to compile, loudly. Every f32
// texture is filterable, every sampler filtering: studio devices enable float32-filterable (gpu-device-owner.ts).

/** One binding's place in a bind group layout, as GPUBindGroupLayoutEntry has it but for its visibility. */
export type GpuWgslBinding =
  | { readonly binding: number; readonly buffer: { readonly type: 'uniform' | 'storage' | 'read-only-storage'; readonly hasDynamicOffset: boolean } }
  | { readonly binding: number; readonly texture: { readonly sampleType: 'float' | 'uint' | 'sint' | 'depth'; readonly viewDimension: GPUTextureViewDimension; readonly multisampled: boolean } }
  | { readonly binding: number; readonly storageTexture: { readonly access: GPUStorageTextureAccess; readonly format: GPUTextureFormat; readonly viewDimension: GPUTextureViewDimension } }
  | { readonly binding: number; readonly sampler: { readonly type: 'filtering' | 'comparison' } };

const DIMENSIONS: Readonly<Record<string, GPUTextureViewDimension>> = {
  '1d': '1d', '2d': '2d', '2d_array': '2d-array', '3d': '3d', 'cube': 'cube', 'cube_array': 'cube-array', 'multisampled_2d': '2d',
};
const ACCESS: Readonly<Record<string, GPUStorageTextureAccess>> = { read: 'read-only', write: 'write-only', read_write: 'read-write' };
const SAMPLE_TYPES: Readonly<Record<string, 'float' | 'uint' | 'sint'>> = { f32: 'float', u32: 'uint', i32: 'sint' };

/** `code`'s global `name: type` declarations at group 0, by binding, with their address space. */
function groupZeroGlobals(code: string) {
  const found = new Map<string, { binding: number; space: string; type: string }>();
  for (const [, group, binding, space, name, type] of code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]*)>)?\s+(\w+)\s*:\s*([^;]+);/g)) {
    if (group === '0') found.set(name, { binding: Number(binding), space: (space ?? '').replaceAll(/\s/g, ''), type: type.trim() });
  }
  return found;
}

/**
 * Each function in `code`, by name: its body, from its opening brace to the one that closes it, and the names its
 * parameters and declarations take there, which hide a global of the name throughout it.
 */
function functionsOf(code: string) {
  const functions = new Map<string, { body: string; locals: ReadonlySet<string> }>();
  for (const match of code.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    const open = code.indexOf('{', match.index), parameters = code.slice(match.index + match[0].length, open);
    let depth = 0, end = open;
    for (; end < code.length; end++) {
      if (code[end] === '{') depth++;
      else if (code[end] === '}' && --depth === 0) break;
    }
    const body = code.slice(open, end + 1);
    const locals = new Set([...parameters.matchAll(/(\w+)\s*:/g), ...body.matchAll(/\b(?:let|const|var(?:<[^>]*>)?)\s+(\w+)/g)].map(([, name]) => name));
    functions.set(match[1], { body, locals });
  }
  return functions;
}

/** A global's binding entry, from its address space and type; throws on a type WebGPU binds no way this knows. */
function bindingOf(binding: number, space: string, type: string, dynamic: boolean): GpuWgslBinding {
  if (space === 'uniform') return { binding, buffer: { type: 'uniform', hasDynamicOffset: dynamic } };
  if (space.startsWith('storage')) return { binding, buffer: { type: space === 'storage,read_write' ? 'storage' : 'read-only-storage', hasDynamicOffset: dynamic } };
  if (type === 'sampler_comparison') return { binding, sampler: { type: 'comparison' } };
  if (type === 'sampler') return { binding, sampler: { type: 'filtering' } };
  const storage = /^texture_storage_(\w+?)\s*<\s*(\w+)\s*,\s*(\w+)\s*>$/.exec(type);
  // SAFETY: WGSL names a storage texel format as WebGPU does, and a module that compiled names a valid one.
  if (storage) return { binding, storageTexture: { format: storage[2] as GPUTextureFormat, access: ACCESS[storage[3]], viewDimension: DIMENSIONS[storage[1]] } };
  const depth = /^texture_depth_(\w+)$/.exec(type);
  if (depth) return { binding, texture: { sampleType: 'depth', viewDimension: DIMENSIONS[depth[1]], multisampled: depth[1] === 'multisampled_2d' } };
  const sampled = /^texture_(\w+?)\s*<\s*(\w+)\s*>$/.exec(type);
  if (sampled && DIMENSIONS[sampled[1]] && SAMPLE_TYPES[sampled[2]]) {
    return { binding, texture: { sampleType: SAMPLE_TYPES[sampled[2]], viewDimension: DIMENSIONS[sampled[1]], multisampled: sampled[1] === 'multisampled_2d' } };
  }
  throw new Error(`gpu wgsl bindings: no layout entry for binding ${binding}'s type ${type}`);
}

/** Bindings at a dynamic offset: by number, or `'uniforms'` for every uniform. */
export type GpuWgslDynamicBindings = readonly (number | 'uniforms')[];

/**
 * The group-0 bindings `entryPoint` in `code` reads, in binding order, those `dynamic` names at a dynamic offset: every
 * global its body reaches, through the functions it calls in turn.
 */
export function gpuWgslEntryBindings(code: string, entryPoint: string, dynamic: GpuWgslDynamicBindings = []): GpuWgslBinding[] {
  const source = code.replaceAll(/\/\/[^\n]*/g, ''), globals = groupZeroGlobals(source), functions = functionsOf(source);
  if (!functions.has(entryPoint)) throw new Error(`gpu wgsl bindings: no function ${entryPoint}`);
  const reached = new Set<string>(), used = new Set<string>();
  for (const pending = [entryPoint]; pending.length;) {
    const name = pending.pop()!;
    if (reached.has(name)) continue;
    reached.add(name);
    const { body, locals } = functions.get(name)!;
    for (const [word] of body.matchAll(/\b[A-Za-z_]\w*\b/g)) {
      if (locals.has(word)) continue;
      if (globals.has(word)) used.add(word);
      else if (functions.has(word)) pending.push(word);
    }
  }
  return [...used].map((name) => {
    const { binding, space, type } = globals.get(name)!;
    return bindingOf(binding, space, type, dynamic.includes(binding) || (space === 'uniform' && dynamic.includes('uniforms')));
  }).toSorted((a, b) => a.binding - b.binding);
}
