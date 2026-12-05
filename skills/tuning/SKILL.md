---
name: tuning
description: Turn a director’s notes into live controls, audition a passage and bake the signed take.
---

# Tuning a piece

Start with the notes someone would give after watching. “Let the signal struggle longer.” “Have it stutter into the hit.” “Make the stick feel looser.” Say the sentence for each control aloud. Name its subject in a group such as **Opening glitch** or **The slip**. Give that group a few choices whose effects someone can see or hear during one pass.

Use `defineVideoTuning({ groups, bindings, build })` from `#studio`. Each group has an id, label and knobs. Its placements give controls a shared target and span. Override a placement when a choice acts somewhere else. Disjoint spans let one edit follow a subject through its appearances. Give choices stable ids across rounds.

- For “hold it longer”, declare `sectionLength` in the storyboard. Its span names the start and the moving end. Its `fill(seconds)` constructs how the scene uses that time. Hold a still and generate fresh faults, repeat a figure, or trim a recording. Build from `length.fill(read(length))`. Check the next cut, the music and a cue either side at both limits.
- For “build into the hit”, call `rhythmFrames` with a span, count and shape. Drive the picture and sound from the same attacks. Return labelled tracks from `inspect` when someone needs to see where each picture or sound lands, using absolute candidate frames and exclusive ends. A project can supply its own shape.
- For “make it wilder”, use `macroKnob`. Apply `macro.map(read(macro))` to the related motion, colour and sound settings. Keep individual filter constants inside the scene.
- Bind a distinct editable event with `cueKnob`. Its timing grip follows the candidate storyboard. For project-specific gestures use `defineTuningGizmo`; supply a direct field with `withTuningField` for custom values.

Run `studio review tune <project> --audit`. Loop each group and try its extremes with sound. A short accent can matter. If you have to single-step to notice the choice, fold it into the phrase. Offer named takes for meaningful combinations. Use the same build for review, proofs and delivery.

## Returning a round

Read `studio review tune <project> --json`. Save the signed decision, revision and proof at its cue before editing source. Archive unresolved pins at their viewed frames. Bake the landing, capture its new proof and replay the join. Post the plates and stable control outcomes with `studio review tune <project> --round <file>`. Its help describes the receipt.
