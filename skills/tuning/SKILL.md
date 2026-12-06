---
name: tuning
description: Turn a director’s notes into live controls, audition a passage and bake the signed take.
---

# Tuning a piece

Name a moment the director recognizes. Choose one to three controls and describe what each changes in the picture or sound. Put finer adjustments under More. Use seconds for time. An object can appear in several beats.

## Author the motion

Declare properties with `directablePart` and pass the parts under `objects` to `defineVideoTuning` from `#studio`. Keep property and event IDs stable. A property inherits its owner’s target and appearance. Resolve structural settings against the storyboard first. Use that clock for beats, pictures, handles and checked frames. In the inspection, use `directionBeat` to place each moment on its actual span and name the curve that shows its effect.

- Declare sampled positions and strengths with `propertyTrack`. Choose a joint, numeric, point, choice or custom domain. Give `bindPropertyTrack` the lower-layer sampler the picture uses. For held drawings, supply both directions of the exposure clock. Project handles through the shot.
- Name the inputs to `drivenProperty`. A stick can follow a turn. A brush can inherit its release velocity from earlier exposures. Declare these historical picture reads.
- Give each `actionStrip` its writable leaves. Bind it with `bindActionStrip`. Use `composePropertyLayers` to apply masked contributions in take order, then director keys. Keep the wave editable independently of the fall.
- Bind editable attacks with `eventTrack` and `bindEventTrack`. Use `sectionLength.fill(seconds)` for a moving cut.

## Direct and bake

Select a beat, change one thing and play through its consequences. A direct timing edit pins an automatic event. Choose **Follow the motion** to release it. To pose a part, scrub to the moment and drag its handle or add a key. A lone key blends into and out of position. A second key extends the passage. Use **New passage** for a separate adjustment or **Hold to cut** to sustain it.

Run `studio review tune <project> --audit`. Audition extremes with sound. Scrub through contacts and declare rig failures with `definePoseChecks`. Compare takes and proof the signed revision at its cue. Read `--json` before baking. Archive unresolved pins and post before/after plates with `--round <file>`. When splitting properties, migrate each draft and kept take. Check its carry receipt.
