---
name: tuning
description: Turn a director’s notes into live controls, audition a passage and bake the signed take.
---

# Tuning a piece

Name each control in words someone would say after watching. Group them by subject with `defineVideoTuning({ groups, bindings, build })` from `#studio`. Give each group a target and span. Override placements for individual appearances. Keep IDs and units stable across rounds.

## Direct a performance

Establish what the actor is doing before the interruption. Stage the trigger, anticipation and action. Let that action drive the follow-through. A faster turn can throw a hinged stick higher and buy time for a wave. Give recognition and consequence separate beats on the reaction’s curve. At release, carry the last supported motion into the body and the freed prop. Rehearsal and delivery need the same acting parts. Scrub the last gripping frame and the first free frame in both looks.

- **When.** Return a `performanceLane` in `inspect(...).performances`. Name beats in causal order on the candidate clock. Plot the rig’s actual response. Use `beatKnob` and `beatDrag` to convert a dragged frame to the director’s quantity, such as the fraction of a fall. Leave fixed landmarks available for seeking.
- **Where.** Bind a bounded `poseKnob` with `definePoseHandle`. Project the joint’s legal path through the drawing transform or shot camera. Park the handle where its effect reads. Combine handles with `combineTuningGizmos`.
- **How it feels.** Sample the rig’s spring or swing with `feelKnob`. Use `curveKnob` for easing and `withTuningComparison` for two feels worth watching together. Use `colorKnob` for ink and swatches.

## Direct a passage

Use `sectionLength.fill(seconds)` to author what fills extra time. Check the next cut and music at both limits. Drive sound and picture from the same `rhythmFrames` and show attacks as absolute, half-open tracks. Bind a single cue with `cueKnob`. Bundle related settings with `macroKnob`. Use scalar fields for amounts, `defineTuningGizmo` for custom gestures and `withTuningField` for custom values.

Run `studio review tune <project> --audit`. Loop the extremes with sound, compare takes, then proof the contact or silhouette that changed. Read `--json` before baking. Archive unresolved pins and proof the signed revision at its cue. Post the before/after plates with `--round <file>`. The new round carries compatible draft values and kept takes. Its receipt identifies omissions.
