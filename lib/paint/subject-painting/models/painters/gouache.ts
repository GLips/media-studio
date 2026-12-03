// gouache.ts: any subject painted in gouache, dark to light as the hand-painted rig cels are: each material's parts
// blocked flat in their colour, then the light, read from the subject's normals against its key
// (`soft`, `cel` or `cel-full`) as bands of the colour's own shade, far parts darker, then features, eyes with a white
// glint, and lines. No outline unless asked: value separates the parts. The shadow it casts is a function of its own.
//
// The brushes and paper colour come from a binding (gouachePainterTechnique's, from its kit's roles and paper).

import type { DirectApplication, Edge, LayerNode, Region } from '#lib/paint/document/models/painting-document.ts';
import type { BrushRef } from '#lib/paint/brush/models/stamp-brush.ts';
import { subjectAreaBox, type SubjectRing } from '#lib/paint/subject/models/subject-geometry.ts';
import type { Subject, SubjectHex, SubjectLineKind } from '#lib/paint/subject/models/subject.ts';
import { hasSubjectTag, SUBJECT_WELL_KNOWN_TAGS } from '#lib/paint/subject/models/subject-tags.ts';
import { subjectAreaRegion } from '../subject-document-geometry.ts';
import {
  requireSubjectPainterOptions, subjectPainterContext, subjectPainterLayers, subjectPaintKey, subjectPaintMaterial, visibleSubjectFeatures, type SubjectPainterContext,
} from '../subject-painter.ts';
import { blendSubjectHex } from './subject-paint-colour.ts';
import { clampSubjectPaint as clamp, directSubjectLayer, subjectLightOptionProblems, subjectOptionHexProblems, subjectOptionRangeProblems } from './subject-paint-kit.ts';
import { subjectPathRuns, subjectSilhouetteStretches, subjectStretchRuns } from './subject-paint-lines.ts';
import {
  planSubjectPaintGroups, subjectGroupFeatureReserves, subjectLaterLighterRegions, subjectPaintedRegions, subjectCheekSpots, subjectEyeMarks, subjectEyeSpots, subjectUnitPx,
  type SubjectPaintGroup,
} from './subject-paint-plan.ts';
import { subjectLightField, subjectLightZoneRings, type LitSubject, type SubjectLightField, type SubjectLightTreatment } from './subject-light-zones.ts';

/** The brushes a gouache subject is painted with: `block` lays flat opaque colour in any shape, `detail` draws lines. */
export type GouacheSubjectBrushes = { readonly block: BrushRef; readonly detail: BrushRef };

/** What a gouache subject is painted with. `paperColor`: the sheet's colour, which the ground shadow is mixed from. */
export type GouacheSubjectBinding = { readonly brushes: GouacheSubjectBrushes; readonly paperColor: SubjectHex };

/**
 * `light` and `terminator` as watercolour's. `shadowDepth` (1, 0..2) scales how far a shade darkens; `lineWeight`
 * scales lines; `lineColor` is the ink of lines and pupils; `blush` a cheek's colour.
 */
export type GouacheSubjectOptions = {
  readonly light: SubjectLightTreatment;
  readonly terminator: number;
  readonly shadowDepth: number;
  readonly lineWeight: number;
  readonly lineColor: SubjectHex;
  readonly blush: SubjectHex;
  /**
   * Outline the form: the silhouette and every occluding edge, as a cartoon's design does. Off, value separates the
   * parts, and only the lines the design draws (authored, creases, material boundaries) are inked.
   */
  readonly contours: boolean;
};

type GouacheContext = SubjectPainterContext<LitSubject, GouacheSubjectOptions>;
type GouacheGroup = SubjectPaintGroup;
type GouacheKit = { readonly context: GouacheContext; readonly binding: GouacheSubjectBinding; readonly unit: number; readonly flood: number; readonly field: SubjectLightField };

/** A dark colour shades toward a cool near-black rather than grey; a glint is white. */
const COOL_DARK: SubjectHex = '#1f2640', WHITE: SubjectHex = '#ffffff';

/** Each line's width as a share of the contour's: a design's own lines (a brow, an eye's ring) read bolder than its forms' edges. */
const LINE_KIND_WEIGHT: Record<SubjectLineKind, number> = { authored: 1.6, 'occluding-edge': 1, crease: 0.7, 'material-boundary': 0.7 };

const gouacheOptionProblems = (options: GouacheSubjectOptions): string[] => [
  ...subjectLightOptionProblems(options.light),
  ...subjectOptionRangeProblems('terminator', options.terminator, -1, 1),
  ...subjectOptionRangeProblems('shadowDepth', options.shadowDepth, 0, 2),
  ...subjectOptionRangeProblems('lineWeight', options.lineWeight, 0.1, 3),
  ...subjectOptionHexProblems('lineColor', options.lineColor),
  ...subjectOptionHexProblems('blush', options.blush),
];

const solid = (hex: SubjectHex) => ({ kind: 'paint' as const, mix: { parts: [{ pigment: hex, amount: 1 }], strength: 1 } });
const darker = (hex: SubjectHex, share: number) => blendSubjectHex(hex, COOL_DARK, clamp(share, 0, 1));

const regionArea = (region: Region, edge?: Edge) => ({ region, ...(edge && { edge }) });
const formGroups = (context: GouacheContext) => planSubjectPaintGroups(context.subject, (part) => !hasSubjectTag(part, SUBJECT_WELL_KNOWN_TAGS.eye));

/** The soft shadow a gouache subject casts on the ground under it, mixed from the paper's colour. */
export function gouacheSubjectShadow(subject: Subject, binding: GouacheSubjectBinding): LayerNode[] {
  if (subject.silhouette.kind === 'hidden') return [];
  const unit = subjectUnitPx(subject), box = subjectAreaBox(subject.silhouette.geometry), key = subjectPaintKey(subject.id, ['ground']);
  return [directSubjectLayer(key, [{
    key: `${key}.shadow`, kind: 'fill', brush: binding.brushes.block, diameterPx: 40, seed: key,
    area: { region: { kind: 'ellipse', center: { x: (box.x0 + box.x1) / 2, y: box.y1 - 0.02 * unit }, radiusX: 0.55 * (box.x1 - box.x0), radiusY: 0.045 * unit } },
    charge: solid(blendSubjectHex(binding.paperColor, '#5c412f', 0.14)),
  }])];
}

function formLayers(kit: GouacheKit): LayerNode[] {
  const { context, binding, flood } = kit, groups = formGroups(context);
  if (!groups.length) return [];
  const key = context.paintKey('form');
  const blocks = groups.map((group): DirectApplication => {
    const name = context.paintKey('form', 'block', ...group.segments);
    return {
      key: name, kind: 'fill', area: { region: subjectAreaRegion(group.area) }, reserves: subjectGroupFeatureReserves(context.subject, group, 'lights'),
      brush: binding.brushes.block, diameterPx: flood, seed: name, charge: solid(group.material.localColor),
    };
  });
  return [directSubjectLayer(key, blocks)];
}

/** A group's light as flat bands of its colour's own shade, clipped to it; `soft` feathers them into each other. */
function groupLightApplications(kit: GouacheKit, group: GouacheGroup): DirectApplication[] {
  const { context, binding, unit, flood, field } = kit;
  const hex = group.material.localColor, region = subjectAreaRegion(group.area), clips = [{ region }];
  const depth = context.options.shadowDepth, t = field.terminator;
  const soft: Edge | undefined = context.options.light === 'soft' ? { kind: 'feather', widthPx: Math.max(4, 0.015 * unit) } : undefined;
  const band = (pass: string, rings: readonly SubjectRing[], share: number): DirectApplication[] => {
    // A shade darkens by share × depth, toward nothing as the depth does; at none it isn't laid.
    if (!rings.length || !(share * depth > 0)) return [];
    const name = context.paintKey('light', pass, ...group.segments);
    return [{ key: name, kind: 'fill', area: regionArea({ kind: 'polygon', rings }, soft), clips, brush: binding.brushes.block, diameterPx: flood, seed: name, charge: solid(darker(hex, share * depth)) }];
  };
  const zone = (above: number | undefined, below: number | undefined) => subjectLightZoneRings(field, group.parts.map(({ visibility }) => visibility.geometry), { ...(above !== undefined && { above }), ...(below !== undefined && { below }) });
  const far = band('far', group.parts.filter(({ side }) => side === 'far').flatMap(({ visibility }) => visibility.geometry.rings), 0.06);
  const passes: Record<SubjectLightTreatment, () => DirectApplication[]> = {
    soft: () => [...far, ...band('turn', zone(undefined, t + 0.3), 0.07), ...band('shade', zone(undefined, t), 0.14)],
    cel: () => [...far, ...band('shade', zone(undefined, t), 0.14)],
    'cel-full': () => [...far, ...band('half', zone(undefined, 0.55), 0.08), ...band('shade', zone(undefined, t), 0.14), ...band('core', zone(t - 0.2, t + 0.1), 0.22)],
  };
  return passes[context.options.light]();
}

/**
 * Each group's bands in a layer of its own under one `light` group: every band is a shade of its own, and a layer's
 * film holds only STAMP_PIGMENT_GROUP_SLOTS pigments, which a many-coloured subject's bands together outrun.
 */
function lightLayers(kit: GouacheKit): LayerNode[] {
  const key = kit.context.paintKey('light');
  const children = formGroups(kit.context).flatMap((group) => {
    const applications = groupLightApplications(kit, group);
    return applications.length ? [directSubjectLayer(kit.context.paintKey('light', ...group.segments), applications)] : [];
  });
  return children.length ? [{ key, children }] : [];
}

/** Region features over the form in their colour: their own material's, else their part's. */
function featureLayers(kit: GouacheKit): LayerNode[] {
  const { context, binding } = kit;
  const regions = subjectPaintedRegions(context.subject);
  if (!regions.length) return [];
  const key = context.paintKey('features');
  const fills = regions.map((feature): DirectApplication => {
    const name = context.paintKey('features', feature.ref);
    return {
      key: name, kind: 'fill', area: { region: subjectAreaRegion(feature.visibility.geometry) }, reserves: subjectLaterLighterRegions(context.subject, feature), brush: binding.brushes.block,
      diameterPx: 30, seed: name, charge: solid(subjectPaintMaterial(context.subject, feature.ref).localColor),
    };
  });
  return [directSubjectLayer(key, fills)];
}

function accentLayers(kit: GouacheKit): LayerNode[] {
  const { context, binding, unit } = kit;
  const eyes = subjectEyeSpots(context.subject), cheeks = subjectCheekSpots(context.subject);
  const applications = eyes.flatMap((eye): DirectApplication[] => {
    const { pupil, glint } = subjectEyeMarks(eye, 0.52, 0.24), name = (pass: string) => context.paintKey('accents', pass, eye.ref);
    const fill = (pass: string, region: Region, hex: SubjectHex): DirectApplication =>
      ({ key: name(pass), kind: 'fill', area: { region }, brush: binding.brushes.block, diameterPx: 30, seed: name(pass), charge: solid(hex) });
    const { lineColor } = context.options;
    const marks = [fill('pupil', eye.iris === undefined ? eye.region : pupil, lineColor), fill('glint', glint, WHITE)];
    return eye.iris === undefined ? marks : [fill('iris', eye.region, eye.iris)].concat(marks);
  });
  const blushes = cheeks.map(({ ref, at }): DirectApplication => {
    const name = context.paintKey('accents', 'blush', ref);
    return { key: name, kind: 'fill', area: { region: { kind: 'ellipse', center: at, radiusX: 0.045 * unit, radiusY: 0.03 * unit } }, brush: binding.brushes.block, diameterPx: 30, seed: name, charge: solid(context.options.blush) };
  });
  if (!applications.length && !blushes.length) return [];
  const key = context.paintKey('accents');
  return [directSubjectLayer(key, [...applications, ...blushes])];
}

/** Lines in solid ink with the detail brush: the contours when asked, and every line the design draws. */
function lineLayers(kit: GouacheKit): LayerNode[] {
  const { context, binding, unit } = kit, { lineWeight, lineColor } = context.options;
  const line = clamp(Math.round(unit * 0.008), 3, 10), runPx = unit * 0.4, hand = { curvature: 0.2 };
  const layers: LayerNode[] = [];
  // One silhouette, each stretch keyed by the part it bounds.
  const stretches = context.options.contours ? subjectSilhouetteStretches(context.subject, line) : [];
  const silhouette = stretches.map(({ part, stretches: owned }): DirectApplication => {
    const name = context.paintKey('lines', 'silhouette', part.ref), diameterPx = line * lineWeight;
    return { key: name, kind: 'stroke', subpaths: subjectStretchRuns(owned, runPx, diameterPx), hand, brush: binding.brushes.detail, diameterPx, seed: name, charge: solid(lineColor) };
  });
  if (silhouette.length) layers.push(directSubjectLayer(context.paintKey('lines', 'silhouette'), silhouette));
  for (const feature of visibleSubjectFeatures(context.subject)) {
    if (feature.kind !== 'path' || (feature.line === 'occluding-edge' && !context.options.contours)) continue;
    const key = context.paintKey('lines', feature.ref), diameterPx = Math.max(2, line * LINE_KIND_WEIGHT[feature.line] * lineWeight);
    layers.push(directSubjectLayer(key, [{
      key: `${key}.ink`, kind: 'stroke', subpaths: subjectPathRuns(feature.visibility.geometry, runPx, diameterPx), hand,
      brush: binding.brushes.detail, diameterPx, seed: key, charge: solid(lineColor),
    }]));
  }
  return layers;
}

/** Gouache's options when a painting gives none: cel light, no contours (value separates the parts). */
export const GOUACHE_SUBJECT_DEFAULTS: GouacheSubjectOptions = {
  light: 'cel', terminator: 0, shadowDepth: 1, lineWeight: 1, lineColor: '#1a1a1a', blush: '#f3a99a', contours: false,
};

/** `subject` in gouache, back to front: the form blocked flat, its light, features, eyes and cheeks, then lines. */
export function paintGouacheSubject(subject: LitSubject, binding: GouacheSubjectBinding, options: GouacheSubjectOptions): LayerNode[] {
  requireSubjectPainterOptions('gouache', gouacheOptionProblems(options));
  const context = subjectPainterContext(subject, options), unit = subjectUnitPx(subject);
  const kit: GouacheKit = { context, binding, unit, flood: clamp(Math.round(unit * 0.08), 30, 80), field: subjectLightField(subject, options.terminator) };
  return subjectPainterLayers('gouache', subject, [...formLayers(kit), ...lightLayers(kit), ...featureLayers(kit), ...accentLayers(kit), ...lineLayers(kit)]);
}
