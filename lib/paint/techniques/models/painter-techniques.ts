// painter-techniques.ts: the watercolour and gouache painters as techniques. Each casts its shadow in a draw of its own,
// shown on no card before the actor so a shot shows it as a still does, and paints the figure in a `paint` draw whose
// params are every one of the painter's options. Neither names a kit: work/ gives each a default kit, or a scene binds one.

import { defineBrushRole, fillBrushRole, lineBrushRole } from '#lib/paint/brush/models/brush-role.ts';
import { WATERCOLOUR_PIGMENTS } from '#lib/paint/materials/models/paint-watercolour-pigments.ts';
import {
  GOUACHE_SUBJECT_DEFAULTS, gouacheSubjectShadow, paintGouacheSubject, type GouacheSubjectOptions,
} from '#lib/paint/subject-painting/models/painters/gouache.ts';
import {
  paintWatercolorSubject, WATERCOLOR_SUBJECT_DEFAULTS, watercolorSubjectShadow, type WatercolorSubjectBinding, type WatercolorSubjectOptions,
} from '#lib/paint/subject-painting/models/painters/watercolor.ts';
import { techniqueDraw } from './technique-step.ts';
import { defineTechnique, type TechniqueBinding } from './paint-technique.ts';

/** A painter technique's one control: how its light is modelled. */
const PAINTER_KNOBS = { light: [['paint', 'light']] } as const;

/** Watercolour's core laid into a shade while it's wet. */
export const watercolorWetBrushRole = defineBrushRole('watercolor-wet', 'a soft-edged wash dropped into a wet shade: its core');
/** Watercolour's marks and regions over the dry form. */
export const watercolorMarkBrushRole = defineBrushRole('watercolor-mark', 'a round laying marks and small regions over dry paint');
/** Watercolour's broken mottle scribbled over each colour. */
export const watercolorTextureBrushRole = defineBrushRole('watercolor-texture', 'a broken, veined brush that mottles a colour');
/** Watercolour's eyes, ink shapes and creases. */
export const watercolorDetailBrushRole = defineBrushRole('watercolor-detail', 'a small round for eyes, ink shapes and creases');

const WATERCOLOR_NEEDS = [fillBrushRole, lineBrushRole, watercolorWetBrushRole, watercolorMarkBrushRole, watercolorTextureBrushRole, watercolorDetailBrushRole] as const;

/** What the watercolour painter paints with in `binding`: its roles' brushes, greying shade in ultramarine and burnt umber. */
const watercolorSubjectBinding = ({ roles }: TechniqueBinding<(typeof WATERCOLOR_NEEDS)[number]['key']>): WatercolorSubjectBinding => ({
  brushes: {
    wash: roles[fillBrushRole.key], wet: roles[watercolorWetBrushRole.key], mark: roles[watercolorMarkBrushRole.key],
    texture: roles[watercolorTextureBrushRole.key], detail: roles[watercolorDetailBrushRole.key], line: roles[lineBrushRole.key],
  },
  pigments: { cool: WATERCOLOUR_PIGMENTS.ultramarine, warm: WATERCOLOUR_PIGMENTS.burntUmber, sky: WATERCOLOUR_PIGMENTS.cerulean },
});

/** The watercolour painter: a cool wet shadow cast on the ground, then the figure washed light first on its kit's paper. */
export const watercolorPainterTechnique = defineTechnique({
  name: 'watercolor', palettes: ['local'], sampling: { fps: 12 }, needs: WATERCOLOR_NEEDS, mediumCan: ['wet-history'],
  plan: (binding) => {
    const painter = watercolorSubjectBinding(binding), { paper, medium } = binding;
    return {
      steps: [
        techniqueDraw('shadow', 'a cool wet shadow cast on the ground', {}, (subject) => watercolorSubjectShadow(subject, painter)),
        techniqueDraw('paint', 'washes light first, the light, a mottle, features and a light ink line', WATERCOLOR_SUBJECT_DEFAULTS,
          (subject, options: WatercolorSubjectOptions) => paintWatercolorSubject(subject, painter, options), ['surface', 'illumination']),
        { name: 'ground', kind: 'place', sheet: ['shadow'], paper, medium, card: 'none' },
        { name: 'actor', kind: 'place', sheet: ['paint'], paper, medium },
      ],
      show: ['ground', 'actor'],
    };
  },
}).withKnobs(PAINTER_KNOBS);

/** The gouache technique inks its contours, where the painter alone leaves value to separate the parts. */
const GOUACHE_TECHNIQUE_DEFAULTS: GouacheSubjectOptions = Object.assign({}, GOUACHE_SUBJECT_DEFAULTS, { contours: true });

/**
 * The gouache painter: a soft shadow cast on the ground, mixed from its kit's paper colour, then cel-lit blocks in its
 * fill brush with contours inked in its line brush.
 */
export const gouachePainterTechnique = defineTechnique({
  name: 'gouache', palettes: ['local'], sampling: { fps: 12 }, needs: [fillBrushRole, lineBrushRole], mediumCan: ['wet-history'],
  plan: ({ roles, paper, medium }) => {
    const painter = { brushes: { block: roles[fillBrushRole.key], detail: roles[lineBrushRole.key] }, paperColor: paper.color };
    return {
      steps: [
        techniqueDraw('shadow', 'a soft shadow cast on the ground', {}, (subject) => gouacheSubjectShadow(subject, painter)),
        techniqueDraw('paint', 'cel-lit gouache blocks and inked contours', GOUACHE_TECHNIQUE_DEFAULTS,
          (subject, options: GouacheSubjectOptions) => paintGouacheSubject(subject, painter, options), ['surface', 'illumination']),
        { name: 'ground', kind: 'place', sheet: ['shadow'], paper, medium, card: 'none' },
        { name: 'actor', kind: 'place', sheet: ['paint'], paper, medium },
      ],
      show: ['ground', 'actor'],
    };
  },
}).withKnobs(PAINTER_KNOBS);
