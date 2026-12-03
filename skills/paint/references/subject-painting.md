# Painting a subject automatically

A subject supplies named parts, materials, features and frames in page pixels. Its painter interprets them.

## Start from the nearest look

Start with your watercolour paint kit’s `lineTechnique`. Inspect it with `printTechnique(lineTechnique)`.
Thin both ink passes with `lineTechnique.with({ inkWeight: 0.6 })`, or recolour the outline alone:

```ts
const blue = deriveTechnique(lineTechnique, {
  name: 'blue-contour', replace: { contour: c => c.with({ lineColor: '#2455bb' }) },
})
```

Add a pass with `add` (see `inkPunchTechnique`): a draw, and a sheet with `card: 'none'` shown `before: 'actor'`.

Place `techniquePlanes` in your PaintedShot; a `process` step shown through an `image` place runs as a shot effect.
Name passes `fill`, `guides`, `contour`, `features`, `shadow` and `ground` where they apply.
For a one-off or wash study, [paint by hand](${CLAUDE_PLUGIN_ROOT}/skills/paint/references/first-painting.md).

**A 3D model** painted as a picture (a portrait in oils) is a subject a look paints after projection, so its marks
can leave the model's edge. A painted texture stops at the mesh: keep it for artwork.

## From a pose to a picture

Give a hatch a stable slot. The look chooses its brush, load and birth path. This hatch runs across the slate.

```ts
import { bindSubjectSurfaceStroke, defineTechnique, findSubjectFrame, findSubjectPart, techniqueDraw, techniqueSurfaceBanks,
  techniqueSurfaceBirths, projectSubjectSurfaceStroke, redrawSeed, subjectAreaRegion, subjectFramePoint,
  subjectPaintKey, type DirectApplication, type Subject, type SubjectSurfaceStroke } from '#studio'

const brush = { kit: 'gouache', brush: 'round' }
const charge = { kind: 'paint', mix: { parts: [{ pigment: '#2b2118', amount: 1 }], strength: 1 } } as const
function propose(subject: Subject, token: string, clips?: DirectApplication['clips']) {
  const frame = findSubjectFrame(subject, 'slate-front')
  if (frame?.status.kind !== 'available') return
  const { basis } = frame.status, at = (x: number, y: number) => subjectFramePoint(basis, { x, y })
  const key = subjectPaintKey(subject.id, [subject.parts.get(frame.owner)!.ref, 'hatch'])
  return { kind: 'stroke', key, seed: redrawSeed(key, token), brush, charge, diameterPx: 3, clips,
    subpaths: [[at(-0.7, 0.2), at(0, 0), at(0.7, -0.2)]] } as const
}
const banksOf = techniqueSurfaceBanks<SubjectSurfaceStroke[]>()
const hatch = techniqueDraw('hatch', 'slate hatching', { renewal: 0 }, (subject, { renewal }, token, _before, drawings) => {
  const part = findSubjectPart(subject, 'slate'), surface = subject.surface
  if (part?.visibility.kind !== 'visible') return []
  const clips = [{ region: subjectAreaRegion(part.visibility.geometry) }], key = subjectPaintKey(subject.id, [part.ref, 'hatch'])
  const births = techniqueSurfaceBirths(drawings?.current.index ?? 0, renewal)
  const banks = drawings && surface?.projector && banksOf(drawings, births.indices, (on, _sheet, i) => {
    const mark = propose(on, drawings.indexed(i).token)
    const bound = mark && on.surface && bindSubjectSurfaceStroke(mark, on.surface, { ...mark.subpaths[0][1], part: part.id })
    return bound ? [bound] : []
  })
  const bound = banks?.get(births.forSlot(key))?.[0]
  const replay = bound && surface && projectSubjectSurfaceStroke(bound, surface, clips)
  if (replay?.kind === 'hidden') return []
  const mark = replay?.kind === 'visible' ? replay.application : propose(subject, drawings?.current.token ?? token, clips)
  return mark ? [{ key: key + '.layer', washes: [{ key: key + '.ink', wetHistory: false, applications: [mark] }] }] : []
})
export const slateLook = defineTechnique({ name: 'slate', palettes: ['local'], sampling: { fps: 12 }, show: ['actor'],
  steps: [hatch, { name: 'actor', kind: 'place', sheet: ['hatch'], paper: { color: '#fffaf0', absorbency: 0.5 }, medium: 'gouache', card: 'none' }],
}, { renewal: [['hatch', 'renewal']] })
```

Pass your posed subject to `techniquePlanes`. Renewal 0 holds the birth, 1 repaints every drawing, and a value between
them renews a share of slots. For an authored band, key each row in its part’s local frame. For sampled paint,
get births and fills from `techniqueSurfaceSites` at the pass spacing and birth generation. A still uses its picture as the rest frame. Supply eye reserves and off-rim gestures from the current pose.

- `techniqueCanvasSoFar` samples deposited colour and coverage. `techniqueRefineDraw` can paint toward `subjectPicture` or
  `techniqueStillReference`.
- A frame from landmarks is unavailable while one is hidden. A projected frame can still place a design on a flat side.
- Give a growing feature, such as charcoal reaching a glove, to the subject returned for the current drawing.

## Painting a subject

To combine a look’s sheets into one painting, supply your subject, look and page size:

```ts
import { techniqueSheets, type PaintingDocument } from '#studio'

const sheets = techniqueSheets(watercolorTechnique.with({ light: 'cel' }), subject, size)
const painting: PaintingDocument = { ...sheets[0].document, layers: sheets.flatMap(({ document }) => document.layers) }
```

- Choose the paint kit’s `watercolorTechnique`, `lineTechnique`, `pencilTechnique` or `gouacheTechnique`, and name its paint kit in the
  project’s `paintKits`. `printTechnique` lists each draw’s parameters.
- Watercolour and gouache show two places: `ground` (the `shadow` draw on no card) and `actor` (the `paint` draw on
  its figure card, so over footage the figure keeps its whites and ends in a soft edge). In a shot, `techniquePlanes`
  places both; name each plane by its place. Drop the shadow with `deriveTechnique`'s `replace` of `shadow`.
- `light` (the knob), from the subject's own key: `soft` (glazes that save the lit side and shade the whole mass),
  `cel` (one hard terminator) or `cel-full` (half-tone, shade and core); `shadowDepth: 0` lays no shade.
- `contours` inks the silhouette and wherever one part lies in front of another (watercolour only where materials
  meet). Line art holds every outline, thinning where it faces the key.
- A draw throws an option out of range, or a subject without the evidence it reads; `studio paint check` names the
  draw behind a problem.
- Check each paint kit, light and pose with `--set`.

Your own subject: `defineSubjectFromThree` (an annotated three.js scene) or `definePrimitiveSubject` (a posed
primitive figure); `checkSubject` says what's wrong. Painters read three tags (`SUBJECT_WELL_KNOWN_TAGS`): `eye`,
a drawn `pupil`, a blush landmark `cheek`.

## Retuning, replacing, finishing

- **Retint a part** by giving it a material of its own: a painter washes each material as one, keyed by it, so the
  part splits off and nothing else reseeds. `preserveLocalColor` on a material holds a brand colour exact.
- **Add paint** as a derived look's added draw, joined to a sheet (`to: 'actor.sheet'`, `before` or `after` a draw)
  or shown on a sheet of its own. Place it by
  `findSubjectPart` and `subjectAreaBox`, or project authored coordinates with `subjectFramePoint`.
- **One piece alone**: `subjectShowingOnly(subject, [selectPart('glove-left')])` hides the other parts, so an effect
  can read a hand apart from its body; layers group by pass, not part.

In gouache, an added dark over the light greys unless you reserve it; in watercolour, a light added by hand needs
paper kept: give the feature a lighter material (the form keeps paper under it) or lay `reserves`.

## Adding a paint kit

A paint kit paints subjects once a `subject-painter.ts` in its folder binds `createWatercolorTechnique`, `createGouacheTechnique`,
`createLineTechnique` or `createPencilTechnique` to its brushes (watercolour's pigments, gouache's paper colour too). A new
medium is your own look: `techniqueDraw`s that read the subject (`subject.parts`, `subjectMaterialOf` for a part's
colour), key every layer with `subjectPaintKey` from what it paints, never an option's value, and name the evidence
they read; `defineTechnique` places them.
