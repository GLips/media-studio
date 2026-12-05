---
name: tuning
description: Author live review controls for a video or still, compare takes, read the reviewer's landing and bake the signed values into the piece.
---

# Tuning a piece

Expose a control when the reviewer can see or hear the choice in context. For a panel that cuts across a beat, offer “When it enters” and “How it arrives”. Give each a stable ID, its current value and enough travel to hear or see both extremes. Open the ordinary video or still review to try it.

- Bind a video with `defineVideoTuning` from `#studio`. Give each reviewed output its exact artifact path and subject. Build the actual piece from the knob reads so playback, a proof frame and the checked render all follow the same change.
- Bind timing with `cueKnob` on the storyboard. Keep the cue in its authored units. Mark the affected span and the edge that moves. Replay across the join with sound and listen for the beat or word the picture should meet.
- Use `curveKnob` and `tuningCurveAt` for the shape of an arrival. Start at the original ease. Compare at the same cue, then play through the settle.
- Name the canvas target the reviewer would point to. Return its normalized region on the resolved frame, including its movement and absences. A grip and its numeric field should move the same value. Give a shared knob several placements so either object leads to the same edit.
- Use `numberKnob` or `choiceKnob` for a value the reviewer already thinks in. When several changes together make one perceptual effect, expose a macro such as “Arrival snap”. Shape its travel for fine control near the likely landing. Keep individual controls available when someone still needs to adjust them independently.
- Offer a few named presets as complete takes using `initialTuningValues` plus overrides. Keep a promising landing, flip against Original and leave a note on the side you judged. Use a checked frame for detail the live preview approximates.

Read `studio review tune <project>` for the landing, comparison notes and signature. An unsigned landing can still move. Bake the signed cue and ease into the source that ordinary playback uses. Replay the join, check the still at its cue and reopen review on the new source. Keep a macro as a named prop when the piece will use that concept again. For a one-off jig, bake the underlying values and retire the mapping, knobs and bindings.

## Writing a knob and canvas gizmo

Use `defineTuningKnob` from `#studio` for a project value. Supply a stable ID, initial JSON value and an editor with a validator. Attach a labelled keyboard-accessible component with `withTuningField(knob, Field, GripMark)`. The field receives `value`, `disabled`, `label` and `land`. The optional mark draws at the projected point and receives the viewed value. For a custom JSON domain use `view: 'custom'`. Supply `editor.nudge` for arrow steps and `editor.stride` for Further and Back off when those actions have meaning in the domain.

In the piece's inspection, call `defineTuningGizmo(knob, values, spec)`. Give it a placed target, an action label, an axis and two functions. `project(frame)` returns a normalized point, a hit region, or both. Return null while absent. `move(frame, from, to)` uses the captured camera or layout to invert the full drag from its starting point. Return a valid authored value. Forward the resulting region, grips and inverse to the inspection. For a camera pose, include an audition with inclusive start (`from`) and end frames, a park frame and a loop flag.

For a travelling value, bind the same knob in both shots and declare each visible run as a half-open span. Project from the same pose that draws the subject. Check the first appearance, the gap and re-entry. Edit at the second appearance and return to the first to verify the shared colour.
