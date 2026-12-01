# Painting a subject automatically

A subject supplies named parts, materials, features and frames in page pixels. Its painter interprets them.

## Start from the nearest look

Import `lineLook` from `#styles/watercolor/subject-painter.ts`. Inspect `printLook(lineLook)`.
Thin both ink passes with `lineLook.with({ inkWeight: 0.6 })`, or recolour the outline alone:

```ts
const blue = deriveLook(lineLook, {
  name: 'blue-contour', replace: { contour: c => c.with({ lineColor: '#2455bb' }) },
})
```

Add a pass with `add` (see `inkPunchLook`): a draw, and a sheet with `card: 'none'` shown `before: 'actor'`. A draw's
callback gets its redraw token; deal random choices from it.

Place `lookPlanes` in your PaintedShot. Publish private recipes with `defineLook` and `lookDraw`.
Name independent passes `fill`, `guides`, `contour`, `features`, `shadow` and `ground` where they apply.
For a one-off or wash study, [paint by hand](${CLAUDE_PLUGIN_ROOT}/skills/paint/references/first-painting.md).

**A 3D model** painted as a picture of it (a portrait in oils, a charcoal study) is a subject painted by a look,
which draws after projection, so its marks can leave the model's edge. A painted texture is read before three.js
renders and stops at the mesh: keep it for artwork the model wears (a label, a pattern on its clothes).

## Marks anchored to a part

`subjectFrameMarks` lays a draw's own strokes in a named frame's local square [-1,1]² (a face's, a flat side's), so
they turn and foreshorten with the part. Copy the felt-tip look's hatching (`#styles/felt-tip/subject-painter.ts`):

```ts
const key = subjectPaintKey(subject.id, [owner.ref, 'marker', `band-${index}`, `stroke-${i}`]);
for (const mark of subjectFrameMarks(frame, owner.visibility, key, token, random => hatchPath(band, i, random))) {
  strokes.push({ ...mark, kind: 'stroke', brush, diameterPx, charge });
}
```

- **The key is the mark's identity:** address it by what it paints, never where it lands, so a cheek turns and its
  hatching stays on it. `random` is seeded by the key and the draw's token: a new drawing on a boiling schedule
  deals a new stroke, the same token the same one. Each drawing projects every mark through its own pose.
- A frame from landmarks (a face) is unavailable while one is hidden, as under a hand; a frame the projection gives
  (a flat side) holds. Anchor marks that must survive an occlusion to the latter.
- **Edges** (last argument): `square` and `outline`, each `clip` (default), `feather` (fades inside) or `overhang`
  (`reachPx`, fading out past it). Overhang the outline, with `occluders: subject`, on a `card: 'none'` sheet, so
  marks leave the silhouette yet stop at nearer parts. `hidden: 'keep'` lays a mark whose path is covered, faded by
  `subjectMarkFadedCharge(charge, mark.shown)`; `'over'` paints over what covers it.
- **A moving model:** give `lookPlanes` `{ poses: drawingSchedule({ fps: 12 }), at: ({ time }) => subject }` and
  each drawing projects its own pose, with marks seeded apart from the pose. A look's `process` step, shown through an
  `image` place, runs as a shot effect over its sheets.

## Painting a subject

```ts
import type { PaintingDocument } from '#lib/paint/document/models/painting-document.ts';
import { lookSheets } from '#lib/paint/looks/models/look-planes.ts';
import { clapperSubject, CLAPPER_SUBJECT_FRAME } from '#brands/media-studio/characters/clapper/clapper-subject.ts';
import { watercolorLook } from '#styles/watercolor/subject-painter.ts';

export default function clapper(): PaintingDocument {
  const size = { widthPx: CLAPPER_SUBJECT_FRAME.width, heightPx: CLAPPER_SUBJECT_FRAME.height };
  const sheets = lookSheets(watercolorLook.with({ light: 'cel' }), clapperSubject('hero', 'happy'), size);
  // One document for every shown sheet, back first: the cast shadow on the paper, then the figure on its card.
  return { ...sheets[0].document, layers: sheets.flatMap(({ document }) => document.layers) };
}
```

- Looks: `watercolorLook`, `lineLook`, `pencilLook` from `#styles/watercolor/subject-painter.ts`, `gouacheLook` from
  `#styles/gouache/subject-painter.ts`; list the style in the project's `styles`. `printLook` lists each draw's
  params: the painter's every option.
- Watercolour and gouache show two places: `ground` (the `shadow` draw on no card) and `actor` (the `paint` draw on
  its figure card, so over footage the figure keeps its whites and ends in a soft edge). In a shot, `lookPlanes`
  places both; name each plane by its place. Drop the shadow with `deriveLook`'s `replace` of `shadow`.
- `light` (the knob), from the subject's own key: `soft` (glazes that save the lit side and shade the whole mass),
  `cel` (one hard terminator) or `cel-full` (half-tone, shade and core).
- `contours` inks the silhouette and wherever one part lies in front of another (watercolour only where two materials
  meet: a seam inside one form is left to the washes). Line art holds every outline, thinning where it faces the key.
- A draw throws an option out of range, or a subject without the evidence it reads; `studio paint check` names the
  draw behind a problem.
- Make style, light and pose properties; check each pairing with `--set`.

Your own subject: `defineSubjectFromThree` (an annotated three.js scene) or `definePrimitiveSubject` (a posed
primitive figure); `checkSubject` says what's wrong. Painters read three tags (`SUBJECT_WELL_KNOWN_TAGS`): `eye`,
a drawn `pupil`, a blush landmark `cheek`.

## Retuning, replacing, finishing

- **Retint a part** by giving it a material of its own: a painter washes each material as one, keyed by it, so the
  part splits off and nothing else reseeds. `preserveLocalColor` on a material holds a brand colour exact.
- **Retune** a whole draw: `.with({ shadowDepth: 1.8 })` in a `deriveLook` `replace`. `shadowDepth: 0` lays no shade.
- **Add paint** as a derived look's added draw, joined to a sheet (`to: 'actor.sheet'`, `before` or `after` a draw)
  or shown on a sheet of its own. Key its layers with `subjectPaintKey` from what they paint; place by
  `findSubjectPart`, `subjectAreaBox` or a frame (`subjectFrameMarks`).
- **One piece alone**: `subjectShowingOnly(subject, [selectPart('glove-left')])` hides the other parts, so an effect
  can read a hand apart from its body; layers group by pass, not part.

In gouache, an added dark over the light greys unless you reserve it; in watercolour, a light added by hand needs
paper kept: give the feature a lighter material (the form keeps paper under it) or lay `reserves`.

## Adding a style

A style paints subjects once a `subject-painter.ts` in its folder binds `createWatercolorLook`, `createGouacheLook`,
`createLineLook` or `createPencilLook` to its brushes (watercolour's pigments, gouache's paper colour too). A new
medium is your own look: `lookDraw`s that read the subject (`subject.parts`, `subjectMaterialOf` for a part's
colour), key every layer with `subjectPaintKey` from what it paints, never an option's value, and name the evidence
they read; `defineLook` places them.
