// stamp-deposit-stamp-wgsl.ts: the WGSL laying a deposit's stamps into its mask and cap (stamp-deposit-drawing.ts),
// by fixed blend (a triangle fan a stamp) or in order (each texel walking its tile's stamps), and the grain both cut by.

import { COVERAGE_FORMULAS_WGSL, stampGrainModeIndex } from '#lib/paint/brush/models/coverage-formulas.ts';
import type { StampBrushGrain } from '#lib/paint/brush/models/stamp-brush.ts';
import { gpuUniformLayout, gpuUniformStruct, gpuUniformWriter, type GpuUniformViews } from '#lib/platform/gpu/models/gpu-uniform-layout.ts';
import { GPU_FULL_FRAME_WGSL } from '#lib/platform/gpu/models/gpu-wgsl.ts';
import { STAMP_ACCUMULATION_LAY_WGSL, STAMP_BLUR_LEVELS } from '../models/stamp-deposit-stages.ts';
import { STAMP_FLOATS, STAMP_ORDERED_TILE } from '../models/stamp-mark-load.ts';
import { stampStageWgsl, type StampStage } from '../models/stamp-stage.ts';
import { STAMP_FILTER_MARGIN, STAMP_FILTER_SPAN } from '../models/stamp-tip-support.ts';
import { STAMP_TIP_HULL_SIDES } from '../models/stamp-tip-hull.ts';
import { STAMP_TIP_TOUCH_WGSL } from '../models/stamp-wet-contact.ts';
import type { StampPaintImage } from './stamp-paint-gpu.ts';

/**
 * A grain as its brush reads it: `place` is its tile (px) and offset (tiles), `shape` its depth, mip level, brightness
 * and contrast; `layer` whether its blend is a layer formula, `aboutMean` its contrast's pivot, `mirror` whether it
 * tiles mirrored.
 */
export const STAMP_GRAIN = gpuUniformLayout('Grain', [['place', 'vec4f'], ['shape', 'vec4f'], ['blend', 'i32'], ['layer', 'u32'], ['aboutMean', 'u32'], ['mirror', 'u32']]);

export const STAMP_GRAIN_WGSL = /* wgsl */ `
${COVERAGE_FORMULAS_WGSL}
${STAMP_GRAIN.wgsl}
// A grain image's mean paint: its smallest mip.
fn grainMean(g: texture_2d<f32>, tile: sampler) -> f32 { return 1.0 - textureSampleLevel(g, tile, vec2f(0.5), 16.0).r; }
// Coverage a cut by the grain's texel \`raw\` (as the image holds it, dark is paint), \`mean\` the grain's mean paint.
// \`share\`: the stamp's share of the grain's depth (STAMP_MARK.grainDepth), 1 for any grain but a rolling one's.
fn grained(a: f32, raw: f32, mean: f32, p: Grain, share: f32) -> f32 {
  return grainCut(a, grainPaint(1.0 - raw, p.shape.z, p.shape.w, p.aboutMean == 1u, mean), p.shape.x * share, p.blend, p.layer == 1u);
}`;

// Each overlapping stamp evaluates the same ribbon: arc length plus distance along the tangent,
// signed distance across its centreline, and the stroke seed. A pose carries the basis with the mark.
const BRISTLE_COLOR_WGSL = /* wgsl */ `
fn ribbon(local: vec2f, normal: vec2f, field: vec4f) -> vec3f {
  let diameter = select(1.0, field.w, field.w != 0.0);
  return vec3f(field.x + dot(local, vec2f(normal.y, -normal.x)) / diameter,
               field.y + dot(local, normal) / abs(diameter), field.z);
}
fn hair(k: i32, seed: u32) -> f32 {
  var h = bitcast<u32>(k) * 0x9e3779b9u + seed;
  h = (h ^ (h >> 16u)) * 0x85ebca6bu;
  return f32((h ^ (h >> 13u)) & 65535u) / 65535.0;
}
fn bristleLight(p: vec3f, settings: vec4f) -> f32 {
  let seed = u32(round(p.z));
  let phase = hair(0, seed) * 6.283185;
  let wave = sin(2.2 * p.x + phase);
  let lane = p.y * settings.x + 0.35 * wave;
  let k = i32(floor(lane));
  let hairs = mix(hair(k, seed), hair(k + 1, seed), smoothstep(0.0, 1.0, fract(lane)));
  let ridge = (p.y - 0.32) * 15.0 + 0.25 * wave;
  return clamp(settings.y * hairs * (0.8 + 0.2 * sin(p.x * 3.1 + p.y * 7.0 + phase)) + settings.z * exp(-ridge * ridge), 0.0, 1.0);
}`;

const STAMP_TURNED_WGSL = /* wgsl */ `
fn turned(v: vec2f, angle: f32) -> vec2f {
  let s = sin(angle);
  let c = cos(angle);
  return vec2f(c * v.x - s * v.y, s * v.x + c * v.y);
}`;

// Integrate 4 × 4 tip cells in stamp coordinates. Each cell's projected area is shared between the pixel
// squares it intersects. Its axis-aligned box approximates a turned cell; normalizing that box conserves its
// mass at every angle and phase. Sampling the cell's mip also includes hairs finer than a cell.
const SMALL_STAMP_WGSL = /* wgsl */ `
fn filteredShare(size: vec2f) -> f32 {
  return 1.0 - smoothstep(2.0, ${STAMP_FILTER_SPAN.toFixed(1)}, max(abs(size.x), abs(size.y)));
}
// The union of the cells' axis-aligned boxes has the turned tip's screen bounds. Grow it by half a pixel per side.
fn smallStampHalfBox(scale: vec2f, rotation: f32) -> vec2f {
  return 0.5 * (abs(turned(vec2f(scale.x, 0.0), rotation)) + abs(turned(vec2f(0.0, scale.y), rotation))) + ${STAMP_FILTER_MARGIN};
}
fn smallStamp(uv: vec2f, shape: vec4f, pressure: f32, grow: f32, seed: u32, grainUv: vec2f, grainGrad: vec4f, grainDepth: f32, mean: f32, fullContact: f32) -> vec3f {
  let axisU = turned(vec2f(shape.x, 0.0), shape.z);
  let axisV = turned(vec2f(0.0, shape.y), shape.z);
  let halfCell = (abs(axisU) + abs(axisV)) * 0.125;
  let mass = abs(shape.x * shape.y) / max(64.0 * halfCell.x * halfCell.y, 1e-12);
  let grad = shape.w * 0.25;
  var sum = vec3f(0.0);
  for (var y = 0; y < 4; y++) {
    for (var x = 0; x < 4; x++) {
      let q = (vec2f(f32(x), f32(y)) + 0.5) * 0.25;
      let delta = (q.x - uv.x) * axisU + (q.y - uv.y) * axisV;
      let overlap = max(vec2f(0.0), min(delta + halfCell, vec2f(0.5)) - max(delta - halfCell, vec2f(-0.5)));
      let weight = mass * overlap.x * overlap.y;
      if (weight == 0.0) { continue; }
      let rawTip = 1.0 - textureSampleGrad(tip, tipClamp, q, vec2f(grad, 0.0), vec2f(0.0, grad)).r;
      var contactPaint = rawTip;
      var press = 1.0;
      if (u.pressed.x > 0.0) {
        let touches = 1.0 - textureSampleGrad(contact, tipClamp, q, vec2f(grad, 0.0), vec2f(0.0, grad)).r;
        press = pressedTip(1.0, touches, pressure, u.pressed.x, u.pressed.y, u.pressed.z, grow);
        contactPaint = rawTip * press;
      }
      if (fullContact > 0.0) {
        sum.z += clamp(contactPaint / fullContact, 0.0, 1.0) * weight;
        continue;
      }
      var a = contactPaint;
      if (u.noise > 0.0) {
        let at = vec2u(max(floor(q * abs(shape.x)), vec2f(0.0)));
        a = tipNoise(a, tipNoiseAt(at.x, at.y, seed), u.noise);
      }
      var cap = 1.0;
      if (u.rolling == 1u) {
        let at = grainUv + grainGrad.xy * delta.x + grainGrad.zw * delta.y;
        let raw = textureSampleGrad(grain, tile, at, grainGrad.xy, grainGrad.zw).r;
        a = grained(a, raw, mean, u.grain, grainDepth);
        cap = grained(1.0, raw, mean, u.grain, grainDepth);
      }
      sum += vec3f(a, cap, 0.0) * weight;
    }
  }
  return sum;
}`;

/** Pixels a hull side on the tip square's edge is pushed out by: past a rasterizer's subpixel snapping (8 bits on most). */
const STAMP_EDGE_SLIVER = (1 / 64).toFixed(6);
// A stamp is its tip's hull (stamp-tip-hull.ts) as a triangle fan, its tip place interpolated: Apple's GPUs fetch
// an interpolated place's texel before the shader runs; computing it took twice as long. A flip mirrors the hull,
// not its sampling, so the hull holds the paint. The tip's center lands on the stamp's place. Mask rows run top first.
export const STAMP_DRAW = gpuUniformLayout('StampDraw', [
  ['resolution', 'vec2f'], ['roundness', 'f32'], ['rolling', 'u32'], ['grain', gpuUniformStruct(STAMP_GRAIN)], ['diameter', 'f32'], ['zoom', 'f32'],
  ['movement', 'f32'], ['hull', { vec4fArray: STAMP_TIP_HULL_SIDES / 2 }], ['span', 'f32'], ['towardFull', 'u32'], ['center', 'vec2f'], ['noise', 'f32'], ['pressed', 'vec4f'],
  ['fullContact', 'f32'], ['loading', 'vec4f'], ['bristleColor', 'vec4f'],
]);
export const stampDrawWgsl = (stage: StampStage) => /* wgsl */ `
${stampStageWgsl(stage)}
${STAMP_DRAW.wgsl}
@group(0) @binding(0) var<uniform> u: StampDraw;
@group(0) @binding(1) var tip: texture_2d<f32>;
@group(0) @binding(2) var grain: texture_2d<f32>;
// Clamped, and anisotropic or not as the tip's sampling says.
@group(0) @binding(3) var tipClamp: sampler;
@group(0) @binding(4) var tile: sampler;
// A pressed tip's contact image, blank when the tip has none (StampBrushTip's pressed, and u.pressed: softness, its
// range's low and high, and the diameter its contacts grow over, 0 for none).
@group(0) @binding(5) var contact: texture_2d<f32>;
// u.loading: a loaded brush's bristles across its width, how unevenly they run dry, how far one side leads and how far
// its film thins (StampBrushUnloading), all 0 for a brush that never unloads.
struct Corner { @builtin(position) position: vec4f, @location(0) tipUv: vec2f, @location(1) alpha: f32, @location(2) @interpolate(flat) tipGrad: vec4f, @location(3) grainUv: vec2f, @location(4) tint: vec4f, @location(5) toward: f32, @location(6) grainDepth: f32, @location(7) noiseAt: vec2f, @location(8) @interpolate(flat) seed: u32, @location(9) @interpolate(flat) pressure: f32, @location(10) @interpolate(flat) grow: f32, @location(11) @interpolate(flat) grainGrad: vec4f, @location(12) across: vec2f, @location(13) @interpolate(flat) centerLoad: vec3f, @location(14) ribbon: vec3f, @location(15) @interpolate(flat) shape: vec4f }
struct Covered { @location(0) mask: vec4f, @location(1) cap: vec4f }
struct Stamp { @location(0) mask: vec4f, @location(1) cap: vec4f, @location(2) tintA: vec4f, @location(3) tintB: vec4f }
${STAMP_GRAIN_WGSL}
${STAMP_TURNED_WGSL}
${BRISTLE_COLOR_WGSL}
${SMALL_STAMP_WGSL}
// \`placed\`: where the stamp was placed (xy), which seeds its noise and places its rolling grain, so a stamp a pose moved
// keeps its tip's, and a copy round a wrapping sheet's seam lays as its stamp does; then a loaded brush's load left (z)
// and its bristles' turn across the stroke (w). \`bristle\`: where the stamp lies among them.
@vertex fn place(@builtin(vertex_index) i: u32, @location(0) stamp: vec4f, @location(1) more: vec4f, @location(2) tint: vec4f, @location(3) last: vec4f, @location(4) placed: vec4f, @location(5) bristle: f32, @location(6) field: vec4f) -> Corner {
  let rest = placed.xy;
  let pair = u.hull[i / 2u];
  let corner = select(pair.xy, pair.zw, (i & 1u) == 1u);
  let flips = u32(more.w);
  let mirror = vec2f(select(1.0, -1.0, (flips & 1u) != 0u), select(1.0, -1.0, (flips & 2u) != 0u));
  // Never thinner than a pixel: Photoshop's Flat brushes (roundness 0) sweep a hairline into a solid ribbon.
  let opacity = last.x;
  let squash = max(u.roundness * last.y, 1.0 / (stamp.z * u.span));
  // A pixel centre on the square's edge is covered on all four sides, as Photoshop and the ordered path cover it. The
  // rasterizer's top-left rule drops it on two sides, so a hull side on the square's edge (stampTipHull puts it there
  // exactly) is pushed out by a sliver of a pixel, whose clamped tip reads the edge texel.
  let edge = select(vec2f(0.0), vec2f(1.0), corner == vec2f(1.0)) - select(vec2f(0.0), vec2f(1.0), corner == vec2f(0.0));
  let scale = vec2f(1.0, squash) * stamp.z * u.span * mirror;
  var uv = corner + edge * ${STAMP_EDGE_SLIVER} / abs(scale);
  var local = turned((uv - u.center) * scale, stamp.w);
  if (filteredShare(scale) > 0.0) {
    let square = array<vec2f, 4>(vec2f(0, 0), vec2f(1, 0), vec2f(1, 1), vec2f(0, 1));
    let q = square[min(i, 3u)];
    let center = turned((0.5 - u.center) * scale, stamp.w);
    local = center + (2.0 * q - 1.0) * (smallStampHalfBox(scale, stamp.w) + ${STAMP_EDGE_SLIVER});
    uv = u.center + turned(local, -stamp.w) / scale;
  }
  // Tip and grain are sampled at their places' gradients over the painting, constant across a stamp (its place is
  // affine in the pixel), as the ordered path samples them. Warning: a fragment's own derivatives aren't
  // deterministic on Apple's GPUs: the same draw now and then lands a pixel a half-float step apart.
  let tipGrad = vec4f(turned(vec2f(1.0, 0.0), -stamp.w) / scale, turned(vec2f(0.0, 1.0), -stamp.w) / scale) * exp2(more.y * ${STAMP_BLUR_LEVELS.toFixed(1)});
  let at = (stamp.xy + local + vec2f(STAGE_MARGIN)) / u.resolution * 2.0 - 1.0;
  // A rolling grain turns with the stamp, grows with its size by zoom and travels the canvas by movement: at
  // movement 1 and constant size it lies still; as size or direction change it slides, a rolling grain's streak.
  let size = u.grain.place.xy * pow(stamp.z / u.diameter, u.zoom);
  let grainUv = turned(local, -more.z) / size + u.movement * rest / u.grain.place.xy + u.grain.place.zw;
  let grainGrad = vec4f(turned(vec2f(1.0, 0.0), -more.z) / size, turned(vec2f(0.0, 1.0), -more.z) / size);
  // A glaze or a build lays flow × opacity toward full; a buildToOpacity lays its flow toward its own opacity.
  let full = u.towardFull == 1u;
  // Noise goes by the tip's pixels at the stamp's width (tipNoiseAt), so it keeps its grain as a stamp shrinks.
  let grow = select(1.0, stamp.z / u.pressed.w, u.pressed.w > 0.0);
  // Affine in the corner, as \`local\` is, so it interpolates exactly: diameters across the stroke, and bristles.
  let across = dot(local, vec2f(cos(placed.w), sin(placed.w))) / stamp.z;
  return Corner(vec4f(at.x, -at.y, 0.0, 1.0), uv, select(more.x, more.x * opacity, full), tipGrad, grainUv, tint, select(opacity, 1.0, full), last.z, uv * stamp.z * u.span, stampNoiseSeed(rest), last.w, grow, grainGrad, vec2f(across, across * u.loading.x + bristle), vec3f(stamp.xy, placed.z), ribbon(local, vec2f(cos(placed.w), sin(placed.w)), field), vec4f(scale, stamp.w, exp2(more.y * ${STAMP_BLUR_LEVELS.toFixed(1)})));
}
// The share of its paint a loaded brush's stamp keeps here (loadKept), 1 for any other.
fn kept(corner: Corner) -> f32 { return loadKept(corner.centerLoad.z, corner.across.x, corner.across.y, u.loading.y, u.loading.z); }
// The share of its pigment the film it lays here carries (loadFilm), given what it keeps.
fn film(corner: Corner, keep: f32) -> f32 { return loadFilm(corner.centerLoad.z, keep, u.loading.w); }
// Cell overlap is measured at the pixel centre. UVs interpolated across raster-snapped corners shift a tiny tip.
fn filteredTipUv(corner: Corner) -> vec2f {
  let local = corner.position.xy - vec2f(STAGE_MARGIN) - corner.centerLoad.xy;
  return u.center + turned(local, -corner.shape.z) / corner.shape.xy;
}
// A stamp's paint (x) and its cap (y): the paint without its tip, how far a glaze's stroke may build there. A rolling
// grain, carried by the stamp, cuts each one.
fn covered(corner: Corner) -> vec2f {
  var tipped = 1.0 - textureSampleGrad(tip, tipClamp, corner.tipUv, corner.tipGrad.xy, corner.tipGrad.zw).r;
  let touches = 1.0 - textureSampleGrad(contact, tipClamp, corner.tipUv, corner.tipGrad.xy, corner.tipGrad.zw).r;
  if (u.pressed.x > 0.0) { tipped = pressedTip(tipped, touches, corner.pressure, u.pressed.x, u.pressed.y, u.pressed.z, corner.grow); }
  if (u.noise > 0.0) { tipped = tipNoise(tipped, tipNoiseAt(u32(max(floor(corner.noiseAt.x), 0.0)), u32(max(floor(corner.noiseAt.y), 0.0)), corner.seed), u.noise); }
  var coverage = vec2f(tipped, 1.0);
  if (u.rolling == 1u) {
    let raw = textureSampleGrad(grain, tile, corner.grainUv, corner.grainGrad.xy, corner.grainGrad.zw).r;
    let mean = grainMean(grain, tile);
    coverage = vec2f(grained(tipped, raw, mean, u.grain, corner.grainDepth), grained(1.0, raw, mean, u.grain, corner.grainDepth));
  }
  let share = filteredShare(corner.shape.xy);
  if (share > 0.0) {
    let uv = filteredTipUv(corner);
    let inside = all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0));
    let mean = select(0.0, grainMean(grain, tile), u.rolling == 1u);
    let area = smallStamp(uv, corner.shape, corner.pressure, corner.grow, corner.seed, corner.grainUv, corner.grainGrad, corner.grainDepth, mean, 0.0);
    coverage = mix(select(vec2f(0.0), coverage, inside), area.xy, share);
  }
  return coverage * corner.alpha * kept(corner);
}
// The mask blends the stamp's paint as alpha over the stroke, toward full or its opacity (colour): B ← lerp(B, O, t·f),
// the layer's fixedBlend plan (stampAccumulationPlan). The pipeline's write masks keep the brush's channel or its
// dual's. A glaze keeps, by max, each pixel's cap (red, green) and its densest stamp (blue, alpha): its stroke builds
// up to the cap, as far as its build says.
// A loaded brush's dry bristle builds no further than it lays, so its opacity falls with its paint.
@fragment fn cover(corner: Corner) -> Covered { let a = covered(corner); return Covered(vec4f(vec3f(corner.toward * kept(corner)), a.x), a.yyxx); }
// A brush with colour dynamics also lays its tint, premultiplied by its coverage, over the tints before it.
// A loaded brush's film (tintB's y) is laid the same way, the share of pigment it carries weighed by its paint.
@fragment fn coverTinted(corner: Corner) -> Stamp {
  let a = covered(corner);
  let keep = kept(corner);
  var light = 0.0;
  if (u.bristleColor.x > 0.0) { light = bristleLight(corner.ribbon, u.bristleColor); }
  return Stamp(vec4f(vec3f(corner.toward * keep), a.x), a.yyxx, vec4f(corner.tint.xyz * a.x, a.x), vec4f(corner.tint.w * a.x, film(corner, keep) * a.x, light * a.x, a.x));
}
// 1 past the stamp's pressure wherever it lays paint, kept by max, so 0 is where no stamp laid any and a stamp at
// pressure 0 still shows (StampPaintCompositor's reads.press).
@fragment fn pressOf(corner: Corner) -> @location(0) vec4f { return vec4f(select(0.0, 1.0 + corner.pressure, covered(corner).x > 0.0)); }
// Where the tool touched (tipTouch, stampTipTouch's twin in stamp-wet-contact.ts): the tip's paint,
// pressed; no noise, grain, opacity or flow, which are paint. Kept by max.
@fragment fn touchOf(corner: Corner) -> @location(0) vec4f {
  let paint = 1.0 - textureSampleGrad(tip, tipClamp, corner.tipUv, corner.tipGrad.xy, corner.tipGrad.zw).r;
  let touches = 1.0 - textureSampleGrad(contact, tipClamp, corner.tipUv, corner.tipGrad.xy, corner.tipGrad.zw).r;
  let pressed = select(1.0, pressedTip(1.0, touches, corner.pressure, u.pressed.x, u.pressed.y, u.pressed.z, corner.grow), u.pressed.x > 0.0);
  var touched = tipTouch(paint, pressed, u.fullContact);
  let share = filteredShare(corner.shape.xy);
  if (share > 0.0) {
    let uv = filteredTipUv(corner);
    let area = smallStamp(uv, corner.shape, corner.pressure, corner.grow, corner.seed, corner.grainUv, corner.grainGrad, corner.grainDepth, 0.0, max(u.fullContact, 1e-4));
    let inside = all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0));
    touched = mix(select(0.0, touched, inside), area.z, share);
  }
  return vec4f(touched);
}
${STAMP_TIP_TOUCH_WGSL}`;

// An `ordered` layer is one triangle over the deposit's box: each texel walks its tile's stamps in order, laying each
// by its accumulation's lay. A stamp's tip place inverts the fixed path's vertex transform; tip and rolling grain are
// sampled at that path's interpolated gradients, the tip's grown by its blur as the fixed path's bias grows it.
export const STAMP_ORDERED_DRAW = gpuUniformLayout('OrderedDraw', [
  ['grain', gpuUniformStruct(STAMP_GRAIN)], ['roundness', 'f32'], ['rolling', 'u32'], ['diameter', 'f32'], ['zoom', 'f32'], ['movement', 'f32'],
  // `first`: the layer's first stamp's first float in its bound slice; `tint`: its first tint's index there.
  ['span', 'f32'], ['first', 'u32'], ['count', 'u32'], ['tint', 'u32'], ['ribbon', 'u32'], ['bins', 'u32'], ['tilesX', 'u32'], ['accumulation', 'i32'], ['center', 'vec2f'], ['noise', 'f32'], ['pressed', 'vec4f'],
  ['loading', 'vec4f'], ['bristleColor', 'vec4f'],
]);
export const stampOrderedDrawWgsl = (stage: StampStage) => /* wgsl */ `
${stampStageWgsl(stage)}
${GPU_FULL_FRAME_WGSL}
${STAMP_ORDERED_DRAW.wgsl}
@group(0) @binding(0) var<uniform> u: OrderedDraw;
@group(0) @binding(1) var tip: texture_2d<f32>;
@group(0) @binding(2) var grain: texture_2d<f32>;
@group(0) @binding(3) var tipClamp: sampler;
@group(0) @binding(4) var tile: sampler;
@group(0) @binding(5) var<storage, read> stamps: array<f32>;
@group(0) @binding(6) var<storage, read> tints: array<vec4f>;
// Each tile's first entry (one past the last after them), then each tile's stamps by index from the layer's first.
@group(0) @binding(7) var<storage, read> bins: array<u32>;
@group(0) @binding(8) var contact: texture_2d<f32>;
@group(0) @binding(9) var<storage, read> ribbons: array<vec4f>;
${STAMP_GRAIN_WGSL}
${STAMP_TURNED_WGSL}
${BRISTLE_COLOR_WGSL}
${SMALL_STAMP_WGSL}
${STAMP_ACCUMULATION_LAY_WGSL}
struct Laid { built: f32, tintA: vec4f, tintB: vec4f }
// \`p\`: a texel's centre on the stage, binned as stamps are (binOrderedStamps).
fn laidInOrder(p: vec2f, tinted: bool) -> Laid {
  let cell = u.bins + (u32(p.y) / ${STAMP_ORDERED_TILE}u) * u.tilesX + u32(p.x) / ${STAMP_ORDERED_TILE}u;
  var laid = Laid(0.0, vec4f(0.0), vec4f(0.0));
  var mean = 0.0;
  if (u.rolling == 1u) { mean = grainMean(grain, tile); }
  for (var k = bins[cell]; k < bins[cell + 1u]; k++) {
    let i = bins[k];
    // A tile's stamps are in order, so the first not yet visible ends it.
    if (i >= u.count) { break; }
    let at = u.first + i * ${STAMP_FLOATS}u;
    let xy = vec2f(stamps[at], stamps[at + 1u]);
    let z = stamps[at + 2u];
    let rotation = stamps[at + 3u];
    let flips = u32(stamps[at + 7u]);
    let mirror = vec2f(select(1.0, -1.0, (flips & 1u) != 0u), select(1.0, -1.0, (flips & 2u) != 0u));
    let squash = max(u.roundness * stamps[at + 9u], 1.0 / (z * u.span));
    let scale = vec2f(1.0, squash) * z * u.span * mirror;
    let local = p - vec2f(STAGE_MARGIN) - xy;
    let uv = turned(local, -rotation) / scale + u.center;
    // Outside its square a stamp lays nothing; inside it but outside its hull its tip is bare, as the fixed path's is.
    let filterWeight = filteredShare(scale);
    let inside = all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0));
    if (!inside) {
      if (filterWeight == 0.0) { continue; }
      let center = turned((0.5 - u.center) * scale, rotation);
      if (any(abs(local - center) > smallStampHalfBox(scale, rotation))) { continue; }
    }
    let blur = exp2(stamps[at + 5u] * ${STAMP_BLUR_LEVELS.toFixed(1)});
    let dx = turned(vec2f(1.0, 0.0), -rotation) / scale * blur;
    let dy = turned(vec2f(0.0, 1.0), -rotation) / scale * blur;
    var a = 1.0 - textureSampleGrad(tip, tipClamp, uv, dx, dy).r;
    let touches = 1.0 - textureSampleGrad(contact, tipClamp, uv, dx, dy).r;
    if (u.pressed.x > 0.0) { a = pressedTip(a, touches, stamps[at + 11u], u.pressed.x, u.pressed.y, u.pressed.z, select(1.0, z / u.pressed.w, u.pressed.w > 0.0)); }
    if (u.noise > 0.0) {
      let noiseAt = max(floor(uv * z * u.span), vec2f(0.0));
      a = tipNoise(a, tipNoiseAt(u32(noiseAt.x), u32(noiseAt.y), stampNoiseSeed(vec2f(stamps[at + 12u], stamps[at + 13u]))), u.noise);
    }
    var grainUv = vec2f(0.0);
    var grainGrad = vec4f(0.0);
    if (u.rolling == 1u) {
      let grainTurn = stamps[at + 6u];
      let size = u.grain.place.xy * pow(z / u.diameter, u.zoom);
      grainUv = turned(local, -grainTurn) / size + u.movement * vec2f(stamps[at + 12u], stamps[at + 13u]) / u.grain.place.xy + u.grain.place.zw;
      grainGrad = vec4f(turned(vec2f(1.0, 0.0), -grainTurn) / size, turned(vec2f(0.0, 1.0), -grainTurn) / size);
      let raw = textureSampleGrad(grain, tile, grainUv, grainGrad.xy, grainGrad.zw).r;
      a = grained(a, raw, mean, u.grain, stamps[at + 10u]);
    }
    if (filterWeight > 0.0) {
      let seed = stampNoiseSeed(vec2f(stamps[at + 12u], stamps[at + 13u]));
      let grow = select(1.0, z / u.pressed.w, u.pressed.w > 0.0);
      let area = smallStamp(uv, vec4f(scale, rotation, blur), stamps[at + 11u], grow, seed, grainUv, grainGrad, stamps[at + 10u], mean, 0.0);
      a = mix(select(0.0, a, inside), area.x, filterWeight);
    }
    // A loaded brush's bristles (loadKept), each laying its paint until it runs dry, up to as much opacity.
    let across = dot(local, vec2f(cos(stamps[at + 15u]), sin(stamps[at + 15u]))) / z;
    let keep = loadKept(stamps[at + 14u], across, across * u.loading.x + stamps[at + 16u], u.loading.y, u.loading.z);
    let paint = a * stamps[at + 4u] * keep;
    laid.built = accumulationLay(laid.built, paint, stamps[at + 8u] * keep, u.accumulation);
    // Tints lay premultiplied, each over those before, as the fixed path's blend lays them. Only a buildToOpacity is
    // laid in order (stampAccumulationPlan), whose blend weighs a tint by the stamp's paint.
    if (tinted) {
      let t = tints[u.tint + i];
      var light = 0.0;
      if (u.bristleColor.x > 0.0) {
        let field = ribbons[u.ribbon + i];
        light = bristleLight(ribbon(local, vec2f(cos(stamps[at + 15u]), sin(stamps[at + 15u])), field), u.bristleColor);
      }
      laid.tintA = vec4f(t.xyz * paint, paint) + laid.tintA * (1.0 - paint);
      laid.tintB = vec4f(t.w * paint, loadFilm(stamps[at + 14u], keep, u.loading.w) * paint, light * paint, paint) + laid.tintB * (1.0 - paint);
    }
  }
  return laid;
}
struct Covered { @location(0) mask: vec4f, @location(1) cap: vec4f }
struct Stamp { @location(0) mask: vec4f, @location(1) cap: vec4f, @location(2) tintA: vec4f, @location(3) tintB: vec4f }
@fragment fn coverOrdered(@builtin(position) at: vec4f) -> Covered { return Covered(vec4f(laidInOrder(at.xy, false).built), vec4f(0.0)); }
@fragment fn coverOrderedTinted(@builtin(position) at: vec4f) -> Stamp {
  let laid = laidInOrder(at.xy, true);
  return Stamp(vec4f(laid.built), vec4f(0.0), laid.tintA, laid.tintB);
}`;

/** The mip level a grain `texture` tiled `tileW` pixels across reads: texels per pixel, as a fragment's derivatives would say. */
export const stampGrainLod = (texture: StampPaintImage, tileW: number) => Math.max(0, Math.log2(texture.width / tileW));

/** Writes a Grain at word `at`: its tile in pixels, its offset in tiles, its mip level and how it reads. */
export function writeStampGrain(views: GpuUniformViews, at: number, grain: StampBrushGrain<StampPaintImage>, tile: readonly [number, number], offset: readonly [number, number], lod: number) {
  const put = gpuUniformWriter(STAMP_GRAIN, views, at);
  put('place', [tile[0], tile[1], offset[0], offset[1]]);
  put('shape', [grain.depth, lod, grain.brightness, grain.contrast]);
  put('blend', stampGrainModeIndex(grain.blend));
  put('layer', grain.blend.family === 'layer' ? 1 : 0);
  put('aboutMean', grain.contrastPivot === 'mean' ? 1 : 0);
  put('mirror', grain.tiling === 'mirror' ? 1 : 0);
}
