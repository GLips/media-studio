---
name: tuning
description: Turn a director’s notes into live controls, audition a passage and bake the signed take.
---

# Tuning a piece

Name the object the director sees and the parts they can move independently. A brush arm, a hinged stick, a camera target and interference strength can each own motion. Keep property and event IDs stable. Use the rig’s full travel and the artist’s units.

## Author the motion

Declare properties with `directablePart` and pass the parts under `objects` to `defineVideoTuning` from `#studio`. Each property inherits its owner’s target and appearance. Resolve structural settings against the storyboard first. Use the resulting clock for pictures, handles and checked frames.

- Declare sampled positions and strengths with `propertyTrack`. Choose a joint, numeric, point, choice or custom domain. Give `bindPropertyTrack` the same lower-layer sample the picture uses. For held drawings, supply both directions of the exposure clock. Project handles through the actual shot.
- Name the inputs to `drivenProperty`. A stick can read a motor and a brush can inherit its release velocity from earlier exposures. Declare those historical picture reads. Enforce timing order only when physically necessary.
- Declare an `actionStrip` with its exact writable leaves. Bind its instance with `bindActionStrip`. Apply active masked contributions in take order with `composePropertyLayers`, then sample director keys. A brush wave can leave the face, card and left hand independent.
- Use `eventTrack` and `bindEventTrack` for attacks or entrances. Use `sectionLength.fill(seconds)` for a moving cut. Source settings can have custom fields, swatches, response curves and world-space gestures.

## Direct and bake

Expand the part. Drag its picture handle or double-click the curve to key the current exposure. A lone key eases over three local exposures on either side. A second key extends the passage. Use **New passage** for a separate adjustment or **Hold to cut** to sustain it.

Move a strip across another part’s beat. Try different counts, periods and sizes. Scrub both sides of release. Declare rig failures with `definePoseChecks`, including requested and achieved contacts when available.

Run `studio review tune <project> --audit`. Audition extremes with sound, compare takes, and proof the signed revision at its cue. Read `--json` before baking. Archive unresolved pins and post before/after plates with `--round <file>`. When splitting properties, migrate each entire draft and kept take. Check its carry receipt.
