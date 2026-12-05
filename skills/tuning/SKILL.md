---
name: tuning
description: Turn a director’s notes into live controls, audition a passage and bake the signed take.
---

# Tuning a piece

Name each control in words someone would say after watching. Group them by subject with `defineVideoTuning({ groups, bindings, build })` from `#studio`. Give each group a target and span. Override placements for individual appearances. Keep IDs and units stable across rounds.

## Direct a performance

Establish what the actor is doing before the interruption. Stage the trigger, anticipation and action. Let that action drive the follow-through. A faster turn can throw a hinged stick higher and buy time for a wave. Give recognition and consequence separate beats on the reaction’s curve. At release, carry the last supported motion into the body and the freed prop. Rehearsal and delivery need the same acting parts. Scrub the last gripping frame and the first free frame in both looks.

- **When.** Return a `performanceLane` in `inspect(...).performances`. Plot the rig’s response. Bind causal beats with `beatKnob` and `beatDrag`. Let followers move toward the next fixed landmark.
- **Where.** Bind a rig joint with `poseKnob` and `definePoseHandle`. Project its path through the drawing transform or shot camera. Park the handle where its effect reads. Combine handles with `combineTuningGizmos`.
- **How it feels.** Use `responseCurveKnob` for a drawn motion. Sample that shape with `responseCurveAt` in the rig and show the resulting response against its beats. Compare named shapes with `withTuningComparison`. Use `curveKnob` for a cubic ease, `feelKnob` for a single physical quantity and `colorKnob` for ink and swatches.

Declare known failures with `definePoseChecks` so directors can sketch past a broken contact and the baker gets the intended pose and its affected frames.

## Direct a passage

Use `sectionLength.fill(seconds)` to author what fills extra time. Check the next cut and music at both limits. Drive sound and picture from the same `rhythmFrames` and show attacks as absolute, half-open tracks. Bind a single cue with `cueKnob`. Bundle related settings with `macroKnob`. Use scalar fields for amounts, `defineTuningGizmo` for custom gestures and `withTuningField` for custom values.

Run `studio review tune <project> --audit`. Loop the extremes with sound, compare takes, then proof the contact or silhouette that changed. Read `--json` before baking. Archive unresolved pins and proof the signed revision at its cue. Post the before/after plates with `--round <file>`. The new round carries compatible draft values and kept takes. Its receipt identifies omissions.
