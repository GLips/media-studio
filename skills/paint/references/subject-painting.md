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

Add a pass with `add` (see `inkPunchLook`): a draw, and a sheet with `card: 'none'` shown `before: 'actor'`.

Place `lookPlanes` in your PaintedShot; a `process` step shown through an `image` place runs as a shot effect.
Name passes `fill`, `guides`, `contour`, `features`, `shadow` and `ground` where they apply.
For a one-off or wash study, [paint by hand](${CLAUDE_PLUGIN_ROOT}/skills/paint/references/first-painting.md).

**A 3D model** painted as a picture (a portrait in oils) is a subject a look paints after projection, so its marks
can leave the model's edge. A painted texture stops at the mesh: keep it for artwork.

## From a pose to a picture

One route paints any subject, a posed 3D model included: a look of your own draws, placed by `lookPlanes`.

```ts
import { defineLook, drawingSchedule, findSubjectFrame, lookDraw, lookPlanes, lookRefineDraw, stampRasterAt, subjectFrameMarks, subjectFramePoint, subjectPaintKey, subjectPicture } from '#studio'

const brush = { style: 'gouache', brush: 'round' } as const
// The lit picture, large brushes then small, each only where the canvas still differs.
const masses = lookRefineDraw('masses', 'the lit picture, large to small', {
  passes: [{ radiusPx: 8, threshold: 0, reach: 6 }, { radiusPx: 3, threshold: 0.3, reach: 4 }],
  brush, breadth: 1, opacity: 0.9,
}, (subject) => subjectPicture(subject), ['surface', 'illumination'])
// Slate hatching presses harder in shadow and overruns the edge.
const hatch = lookDraw('hatch', 'slate hatching, heavier in shadow', {}, (subject, _params, token) => {
  const light = subjectPicture(subject, (_material, lit) => [lit, lit, lit]), front = findSubjectFrame(subject, 'slate-front')!.status
  const pressureAt = (local: { x: number; y: number }) => {
    if (front.kind !== 'available') return 0
    const { x, y } = subjectFramePoint(front.basis, local)
    return 1 - (stampRasterAt(light, x, y)?.[0] ?? 1)
  }
  const charge = { kind: 'paint', mix: { parts: [{ pigment: '#2b2118', amount: 1 }], strength: 1 } } as const
  const applications = Array.from({ length: 12 }, (_, i) => subjectFrameMarks(subject, 'slate-front',
    { address: ['hatch', `stroke-${i}`], token, brush, diameterPx: 3, charge },
    (random) => Array.from({ length: 9 }, (_, k) => {
      const at = { x: -1.2 + 0.3 * k, y: i / 6 - 0.95 + 0.0125 * k * random() }
      return { ...at, pressure: pressureAt(at) }
    }),
    { square: { kind: 'overhang' }, outline: { kind: 'overhang', reachPx: 6 } })).flat()
  const key = subjectPaintKey(subject.id, ['hatch'])
  return applications.length ? [{ key, washes: [{ key: `${key}.ink`, wetHistory: false, applications }] }] : []
}, ['surface', 'illumination'])
export const slateLook = defineLook({
  name: 'slate', palettes: ['local'], sampling: { fps: 12 }, show: ['actor'],
  steps: [masses, hatch, { name: 'actor', kind: 'place', sheet: ['masses', 'hatch'], paper, medium: 'gouache', card: 'none' }],
}, {})
// In the shot: each drawing projects its own pose, and the marks keep their seeds.
const planes = lookPlanes(slateLook, { poses: drawingSchedule({ fps: 12 }), at: ({ time }) => clapperAt(time) }, size,
  (place) => ({ id: place, depth: 1 }))
```

- **Refining toward a reference**: `lookCanvasSoFar(before, grid)` samples deposited colour and coverage. `lookRefineDraw` paints any `StampRaster`: a
  subject's lit picture (`subjectPicture`) or a still (`lookStillReference`).
- **Surface strokes.** Bind with `bindSubjectSurfaceStroke`, replay with `projectSubjectSurfaceStroke`, then apply
  current reserves. `lookSurfaceBirths` and `lookSurfaceBanks` schedule renewal.
- **Authored frame geometry.** `subjectFrameMarks` and `subjectFrameFill` project local-square paths and regions
  into the current drawing. Use them for birth proposals or off-rim gestures.
- A frame from landmarks (a face) is unavailable while one is hidden; one the projection gives (a flat side) holds.
- **Change over time** (charcoal reaching a glove) belongs in the subject `at({ time })` returns: a growing feature.
- **Edges** (`square`, `outline`, `hidden`; their kinds in `studio api`): an `overhang` outline leaves the model's
  edge yet stops at nearer parts, on a `card: 'none'` sheet so the silhouette doesn't cut it. `hidden: 'fade'` eases
  paint out as its part turns away.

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
  params.
- Watercolour and gouache show two places: `ground` (the `shadow` draw on no card) and `actor` (the `paint` draw on
  its figure card, so over footage the figure keeps its whites and ends in a soft edge). In a shot, `lookPlanes`
  places both; name each plane by its place. Drop the shadow with `deriveLook`'s `replace` of `shadow`.
- `light` (the knob), from the subject's own key: `soft` (glazes that save the lit side and shade the whole mass),
  `cel` (one hard terminator) or `cel-full` (half-tone, shade and core); `shadowDepth: 0` lays no shade.
- `contours` inks the silhouette and wherever one part lies in front of another (watercolour only where materials
  meet). Line art holds every outline, thinning where it faces the key.
- A draw throws an option out of range, or a subject without the evidence it reads; `studio paint check` names the
  draw behind a problem.
- Check each style, light and pose with `--set`.

Your own subject: `defineSubjectFromThree` (an annotated three.js scene) or `definePrimitiveSubject` (a posed
primitive figure); `checkSubject` says what's wrong. Painters read three tags (`SUBJECT_WELL_KNOWN_TAGS`): `eye`,
a drawn `pupil`, a blush landmark `cheek`.

## Retuning, replacing, finishing

- **Retint a part** by giving it a material of its own: a painter washes each material as one, keyed by it, so the
  part splits off and nothing else reseeds. `preserveLocalColor` on a material holds a brand colour exact.
- **Add paint** as a derived look's added draw, joined to a sheet (`to: 'actor.sheet'`, `before` or `after` a draw)
  or shown on a sheet of its own. Place it by
  `findSubjectPart`, `subjectAreaBox` or a frame (`subjectFrameMarks`, `subjectFrameFill`).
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
