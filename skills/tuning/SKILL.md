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

Before changing source, read `studio review tune <project> --json`. Keep the decision ID and revision beside a PNG of the landed take at the cue you intend to bake. After the edit, capture the new source at the corresponding cue. Read the new source epoch and use `studio review tune <project> --round <file>` to post both frames and declare what happened to each stable control ID. The JSON shape is in `studio review tune --help`. Keep the ID through a rename. Declare a range or unit edit as changed so the reviewer can land it again.
For an open pin without a frame image, save the old take at the pin’s own frame before editing. Include that image in the declaration’s pins so the reviewer can return to it after the bake.
