// render-device.ts: what a render's pages draw on. `gpu` is the machine's one GPU, taken under the studio's lease
// (gpu-lease.ts). `cpu` is Chrome's SwiftShader, whose WebGPU and GL run on the processor: no lease, so it never queues
// behind a GPU render, but slower per pixel and without the features stamp painting needs. A playblast draws on it.

export type RenderDevice = 'gpu' | 'cpu';

/** The WebGPU adapter architecture Chrome reports for SwiftShader, which a `cpu` render's browser must have. */
export const SWIFTSHADER_WEBGPU_ARCHITECTURE = 'swiftshader';
