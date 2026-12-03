// subject-figure-card.ts: a look's sheet on a figure card: its own sheet whose paper covers the subject's silhouette
// and thins out past it with the paint, so the figure's whites stay and its bleed ends as a soft glaze over what's
// behind it when it's laid over footage or another plane.

import type { Key, LayerNode } from '#lib/paint/document/models/painting-document.ts';
import type { Paper } from '#lib/paint/paint-kit/models/paint-kit.ts';
import type { Subject } from '#lib/paint/subject/models/subject.ts';
import { subjectAreaRegion } from './subject-document-geometry.ts';
import { subjectUnitPx } from './painters/subject-paint-plan.ts';

/** How far past its silhouette a figure card thins out, as a share of the subject's height: about a watercolour bleed's reach. */
const SUBJECT_FIGURE_CARD_FADE = 0.015;

/**
 * `children` on a sheet of `paper` keyed `key`, its card covering the subject's silhouette. A hidden subject's group
 * has no card, so a shot still finds `key` at every moment.
 */
export function subjectFigureSheet(subject: Subject, children: readonly LayerNode[], { key, paper }: { readonly key: Key; readonly paper: Paper }): LayerNode {
  if (subject.silhouette.kind === 'hidden') return { key, children };
  const card = { figure: subjectAreaRegion(subject.silhouette.geometry), fadePx: SUBJECT_FIGURE_CARD_FADE * subjectUnitPx(subject) };
  return { key, sheet: { kind: 'own', paper, card }, children };
}
