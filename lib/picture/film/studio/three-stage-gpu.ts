// three-stage-gpu.ts: what a ThreeStage keeps on its device between frames: its owner and the owner's one three.js
// renderer, the canvas it shows, the texture each exposure renders into, the lens (lens-compositor.ts) that averages
// and blooms the exposures, the pass that tone maps and encodes the lens's image, and its prefiltered rooms.

import {
  Color, DirectionalLight, ExternalTexture, InstancedMesh, NodeMaterial, NoToneMapping, PMREMGenerator, PointLight, QuadMesh, SpotLight, Texture, Vector3,
  Material, Scene, type Node, type Object3D, type RenderTarget, type ToneMapping,
} from 'three/webgpu';
import { createPictureFrameCache } from '#lib/picture/frame/studio/picture-frame-cache.ts';
import { clamp, float, max, mix, pow, screenUV, step, texture, toneMapping, uniform, vec3, vec4 } from 'three/tsl';
import { createGpuDeviceOwner, type GpuDeviceOwner } from '#lib/platform/gpu/studio/gpu-device-owner.ts';
import { createGpuCanvasOutput, type GpuCanvasOutput } from '#lib/platform/gpu/studio/gpu-canvas-output.ts';
import { isThreeGeometryDrawable, type StudioThreeRenderer } from '#lib/platform/gpu/studio/studio-three-renderer.ts';
import { createLensCompositor } from '#lib/picture/lens/studio/lens-compositor.ts';

/**
 * Bloom, the lens's: linear light past `threshold` (1 is white before tone mapping) spread by a gaussian `sigma`
 * frame px, times `strength`, added before tone mapping.
 */
export type ThreeBloom = { strength: number; sigma: number; threshold: number };

/**
 * A room for reflections and fill, prefiltered once per device and kept under `key`. `scene` builds it (the stage
 * disposes its meshes once prefiltered); `blur` softens it (0.04).
 */
export type ThreeEnvironment = { key: string; scene: () => Scene; blur?: number };

/** How a frame's average is shown: tone mapped, bloomed, and laid over `backdrop` when `transparent`. */
export type ThreeStageLook = { toneMapping: ToneMapping; exposure: number; bloom: ThreeBloom | undefined; transparent: boolean; backdrop: string };

type Disposable = { dispose(): void };

/**
 * sRGB's transfer curve, linear light to encoded. three's own (sRGBTransferOETF) is typed as an untyped node, which
 * TSL's typed vectors won't take.
 */
function encodeSrgb(linear: Node<'vec3'>): Node<'vec3'> {
  return mix(pow(linear, vec3(1 / 2.4)).mul(1.055).sub(0.055), linear.mul(12.92), step(linear, vec3(0.0031308)));
}

/** A full-frame pass: its fragment is `fragment` alone, with no lighting, colour space or tone mapping of three's. */
function rawPass(fragment: Node): QuadMesh & { material: NodeMaterial } {
  const material = new NodeMaterial();
  material.fragmentNode = fragment;
  Object.assign(material, { depthTest: false, depthWrite: false });
  return Object.assign(new QuadMesh(material), { material });
}

/** The output pass for one structure of look (tone mapping, transparency). */
type ThreeStageOutputPass = { key: string; pass: ReturnType<typeof rawPass> };

export type ThreeStageGpu = Awaited<ReturnType<typeof createThreeStageGpu>>;

const LINEAR_IMAGE = 'rgba16float';

/**
 * A stage's device, renderer and canvas, `width` × `height`, on a draft's device when `draft` (picture-draft.ts). What
 * changes between frames (the exposure's share, the look's numbers) goes through uniforms, never a recompile.
 */
export async function createThreeStageGpu(canvas: HTMLCanvasElement, { width, height, transparent, draft }: { width: number; height: number; transparent: boolean; draft: boolean }) {
  const owner: GpuDeviceOwner = await createGpuDeviceOwner({ draft });
  let three: StudioThreeRenderer, output: GpuCanvasOutput;
  try {
    three = await owner.three();
    output = await createGpuCanvasOutput(owner, canvas, { width, height, transparent });
  } catch (error) {
    owner.dispose();
    throw error;
  }
  const { renderer } = three, device = owner.webgpu;
  const cache = createPictureFrameCache(width * height * 4, {
    allocate: () => device.createTexture({ label: 'rehearsal frame', size: [width, height], format: 'rgba8unorm', usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }),
    capture(saved) {
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToTexture({texture: output.texture}, {texture: saved}, [width, height]);
      device.queue.submit([encoder.finish()]);
    },
    present: saved => output.present(saved),
  });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.autoClear = false;

  const ownTexture = (label: string) => device.createTexture({
    label, size: [width, height], format: LINEAR_IMAGE, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const exposed = ownTexture('three stage exposure'), developed = ownTexture('three stage image');
  const exposedView = exposed.createView(), developedView = developed.createView();
  const lens = createLensCompositor(device, { width, height });
  const single = three.targetInto(exposed);
  let msaa: RenderTarget | null = null;
  const shown = three.targetInto(output.texture);
  const image = new ExternalTexture(developed), directImage = new ExternalTexture(exposed);

  /**
   * Tone maps the lens's image and encodes it for the canvas. Encoded alone, a transparent (premultiplied) image would
   * brighten partial cover and clip added light white over a light page. So it's laid over the backdrop in linear
   * light, encoded, and the backdrop's share taken out: composited over that colour, the page shows the linear blend.
   */
  const backdrop = uniform(new Vector3()), exposure = uniform(1);
  let looked: ThreeStageOutputPass | null = null;
  const outputPass = ({ toneMapping: mapping, transparent: clear }: ThreeStageLook, direct: boolean) => {
    const key = `${mapping}|${clear}|${direct}`;
    if (looked?.key !== key) {
      looked?.pass.material.dispose();
      // Read at the pixel drawn: the lens's rows run down, as the target's do.
      const lit = texture(direct ? directImage : image, screenUV);
      // toneMapping gives a vec4 (its colour's alpha kept), whatever its types say.
      const light: Node<'vec3'> = mapping === NoToneMapping ? lit.rgb : toneMapping(mapping, exposure, lit).rgb;
      const cover: Node<'float'> = clear ? clamp(lit.a, 0, 1) : float(1);
      const uncovered = cover.oneMinus();
      const seen = encodeSrgb(light.add(backdrop.mul(uncovered)));
      looked = { key, pass: rawPass(vec4(max(seen.sub(encodeSrgb(backdrop).mul(uncovered)), vec3(0)), cover)) };
    }
    return looked.pass;
  };

  const rooms = new Map<string, Texture>();
  const keep = new Set<Disposable>();
  const parts = createThreeKeptParts(keep);

  return {
    owner, renderer, keep, cache,
    /** Parts kept for the stage's life: the live player's, which needs no frame to stand alone. */
    parts,
    /** The target exposure `index` of `count` renders into: multisampled for the frames too few to antialias themselves. */
    exposureTarget(count: number) {
      if (count >= 4) return single;
      msaa ??= three.targetInto(exposed, { samples: 4 });
      return msaa;
    },
    /**
     * A frame of `count` exposures: `addExposure` hands the lens each one just rendered, then `show` develops them,
     * looked at as `look` says, onto the canvas.
     */
    beginFrame(count: number, direct: boolean) {
      // A single unbloomed exposure is already the linear, premultiplied image the lens would return.
      const frame = direct ? null : lens.beginFrame(count);
      const submitted = (label: string, encode: (encoder: GPUCommandEncoder) => void) => {
        const encoder = device.createCommandEncoder({ label });
        encode(encoder);
        lens.flush();
        device.queue.submit([encoder.finish()]);
      };
      return {
        addExposure: () => { if (frame) submitted('three stage exposure', (encoder) => frame.exposureImage(encoder, exposedView)); },
        show: (look: ThreeStageLook) => {
          const { bloom } = look;
          if (frame) submitted('three stage develop', (encoder) => frame.develop(encoder, {
            bloom: bloom ? { sigma: bloom.sigma, strength: bloom.strength, glow: { threshold: bloom.threshold } } : null,
            into: developedView, format: LINEAR_IMAGE, encoding: { kind: 'linear' },
          }));
          backdrop.value.setFromColor(new Color(look.transparent ? look.backdrop : '#000000'));
          exposure.value = look.exposure;
          renderer.setRenderTarget(shown);
          outputPass(look, direct).render(renderer);
          renderer.setRenderTarget(null);
          output.present();
        },
      };
    },
    /** The room prefiltered for this device, built on first use: it's the same every frame, and costly to make. */
    room(env: ThreeEnvironment) {
      let made = rooms.get(env.key);
      if (!made) {
        const pmrem = new PMREMGenerator(renderer);
        const scene = env.scene();
        made = pmrem.fromScene(scene, env.blur ?? 0.04).texture;
        for (const r of threeSceneResources(scene, keep)) r.dispose();
        pmrem.dispose();
        rooms.set(env.key, made);
        keep.add(made);
      }
      return made;
    },
    dispose() {
      cache.clear();
      parts.dispose();
      for (const t of [single, msaa, shown]) t?.dispose();
      looked?.pass.material.dispose();
      image.dispose();
      directImage.dispose();
      for (const t of rooms.values()) t.dispose();
      lens.dispose();
      exposed.destroy();
      developed.destroy();
      output.dispose();
      owner.dispose();
    },
  };
}

const isThreeTexture = (value: unknown): value is Texture => value instanceof Texture;

/**
 * Parts and materials a draw builds once and hands to every exposure while they're kept (ThreeSample.kept): what they
 * hold on the GPU joins `keep`, so the stage never frees it and three.js never recompiles a kept material.
 */
export type ThreeKeptParts = ReturnType<typeof createThreeKeptParts>;

export function createThreeKeptParts(keep: Set<Disposable>) {
  const parts = new Map<string, { part: Object3D | Material; holds: Set<Disposable> }>();
  return {
    part: <T extends Object3D | Material>(key: string, build: () => T): T => {
      const known = parts.get(key);
      // SAFETY: a key names everything its part is built from (ThreeSample.kept), so it was built by a `build` of this T.
      if (known) return known.part as T;
      const part = build();
      const holds = part instanceof Material ? threeMaterialResources(part, keep) : threeSceneResources(part, keep);
      for (const r of holds) keep.add(r);
      parts.set(key, { part, holds });
      return part;
    },
    dispose: () => {
      for (const { part, holds } of parts.values()) {
        if (!(part instanceof Material)) part.removeFromParent();
        for (const r of holds) {
          keep.delete(r);
          r.dispose();
        }
      }
      parts.clear();
    },
  };
}

/** A material and its maps, but for `keep`. A material's maps are its own fields, under names that differ by kind. */
function threeMaterialResources(m: Material, keep: ReadonlySet<Disposable>): Set<Disposable> {
  const out = new Set<Disposable>();
  for (const value of [m, ...Object.values(m).filter(isThreeTexture)]) if (!keep.has(value)) out.add(value);
  return out;
}

/** What a drawn scene (or any part of one) holds on the GPU, but for `keep` (the stage's rooms and kept parts). */
export function threeSceneResources(scene: Object3D, keep: ReadonlySet<Disposable>): Set<Disposable> {
  const out = new Set<Disposable>();
  const add = (value: Disposable) => {
    if (!keep.has(value)) out.add(value);
  };
  const addMaterial = (m: Material | undefined) => {
    if (m) for (const r of threeMaterialResources(m, keep)) out.add(r);
  };
  scene.traverse((object) => {
    if (isThreeGeometryDrawable(object)) {
      add(object.geometry);
      for (const m of Array.isArray(object.material) ? object.material : [object.material]) addMaterial(m);
      // An instanced mesh's matrices and colours are its own buffers, not its geometry's.
      if (object instanceof InstancedMesh) add(object);
    }
    if ((object instanceof DirectionalLight || object instanceof SpotLight || object instanceof PointLight) && object.castShadow) add(object.shadow);
  });
  if (scene instanceof Scene) for (const value of [scene.environment, scene.background]) if (isThreeTexture(value)) add(value);
  return out;
}
