---
name: tuning
description: Author live review controls, compare takes and bake the reviewer's signed landing into a video or still.
---

# Tuning a piece

Give the reviewer a perceptual choice such as “When it enters”. Bind each artifact path and subject with `defineVideoTuning`. Build ordinary playback, proof frames and delivery from the same knob reads.

- Bind a storyboard cue with `cueKnob`. Declare its moving edge and affected span. Use seconds or beats for the reviewer’s labels and units. In video inspection, project the grip on the candidate timeline and pass the dragged position to the cue’s `valueAtFrame`. Tap on the beat, replay the join with sound and check the fixed cut.
- Bind an arrival with `curveKnob` and `tuningCurveAt`. Use `numberKnob` or `choiceKnob` for named values. A macro can coordinate several changes. Give it fine travel near the likely landing.
- Offer complete named takes using `initialTuningValues` plus overrides. Flip at the same cue, keep the preferred values and pin a note on the viewed side. Request a checked frame for paint detail.

## Project fields and grips

Use `defineTuningKnob` from `#studio` with a stable ID, initial JSON value and validator. A custom domain uses `view: 'custom'`. Attach a keyboard-accessible field and optional grip mark with `withTuningField(knob, Field, GripMark)`. The field receives value, disabled, label and land. Supply editor.nudge for arrows and editor.stride for Further and Back off.

Call `defineTuningGizmo(knob, values, spec)` in inspection. Give the target an action label and axis. Project a normalized point, region or both from the drawing pose. Return null during absences. Invert the cumulative drag from the captured layout in move. Forward region, grips and moveGrip. A camera audition supplies inclusive from and end frames, park and loop.

Bind a travelling value once across disjoint half-open spans. Edit at re-entry, jump back and check the first appearance.

## Returning a round

Read `studio review tune <project> --json` before editing. Save the signed decision ID, revision and a PNG of the landed take at the bake cue. Capture open pins without images at their own frames. Bake the signed values into ordinary source and capture the corresponding new frame. Replay the join and check the still.

Post both plates, pins and the new epoch with `studio review tune <project> --round <file>`. Declare each stable ID’s outcome. Preserve IDs through renames, declare changed ranges or units and retire one-off controls. See `studio review tune --help` for the declaration format.
