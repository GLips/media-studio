// painter-looks.ts: the watercolour and gouache painters as looks. Each casts its shadow in a draw of its own, shown on
// no card before the actor so a shot shows it as a still does, and paints the figure in a `paint` draw whose params
// are every one of the painter's options. A style binds its brushes; work/ derives from these or writes its own draws.

import type { Paper } from '#lib/paint/document/models/painting-document.ts';
import {
  GOUACHE_SUBJECT_DEFAULTS, gouacheSubjectShadow, paintGouacheSubject, type GouacheSubjectBinding, type GouacheSubjectOptions,
} from '#lib/paint/subject-painting/models/painters/gouache.ts';
import {
  paintWatercolorSubject, WATERCOLOR_SUBJECT_DEFAULTS, watercolorSubjectShadow, type WatercolorSubjectBinding, type WatercolorSubjectOptions,
} from '#lib/paint/subject-painting/models/painters/watercolor.ts';
import { lookDraw } from './look-step.ts';
import { defineLook } from './paint-look.ts';

/** A painter look's one control: how its light is modelled. */
const PAINTER_KNOBS = { light: [['paint', 'light']] } as const;

const WATERCOLOR_LOOK_PAPER: Paper = { color: '#fbf6ea', absorbency: 0.4 };

/** Bind the watercolour painter to a style's brushes and pigments: a cast shadow, then the figure on watercolour paper. */
export function createWatercolorLook(binding: WatercolorSubjectBinding) {
  return defineLook({
    name: 'watercolor', palettes: ['local'], sampling: { fps: 12 },
    steps: [
      lookDraw('shadow', 'a cool wet shadow cast on the ground', {}, (subject) => watercolorSubjectShadow(subject, binding)),
      lookDraw('paint', 'washes light first, the light, a mottle, features and a light ink line', WATERCOLOR_SUBJECT_DEFAULTS,
        (subject, options: WatercolorSubjectOptions) => paintWatercolorSubject(subject, binding, options), ['surface', 'illumination']),
      { name: 'ground', kind: 'place', sheet: ['shadow'], paper: WATERCOLOR_LOOK_PAPER, medium: 'watercolour', card: 'none' },
      { name: 'actor', kind: 'place', sheet: ['paint'], paper: WATERCOLOR_LOOK_PAPER, medium: 'watercolour' },
    ],
    show: ['ground', 'actor'],
  }, PAINTER_KNOBS);
}

/** The gouache look inks its contours, where the painter alone leaves value to separate the parts. */
const GOUACHE_LOOK_DEFAULTS: GouacheSubjectOptions = Object.assign({}, GOUACHE_SUBJECT_DEFAULTS, { contours: true });

/** Bind the gouache painter to a style's brushes and paper: a cast shadow, then cel-lit blocks with inked contours. */
export function createGouacheLook(binding: GouacheSubjectBinding) {
  const paper: Paper = { color: binding.paperColor, absorbency: 0.3 };
  return defineLook({
    name: 'gouache', palettes: ['local'], sampling: { fps: 12 },
    steps: [
      lookDraw('shadow', 'a soft shadow cast on the ground', {}, (subject) => gouacheSubjectShadow(subject, binding)),
      lookDraw('paint', 'cel-lit gouache blocks and inked contours', GOUACHE_LOOK_DEFAULTS,
        (subject, options: GouacheSubjectOptions) => paintGouacheSubject(subject, binding, options), ['surface', 'illumination']),
      { name: 'ground', kind: 'place', sheet: ['shadow'], paper, medium: 'gouache', card: 'none' },
      { name: 'actor', kind: 'place', sheet: ['paint'], paper, medium: 'gouache' },
    ],
    show: ['ground', 'actor'],
  }, PAINTER_KNOBS);
}
