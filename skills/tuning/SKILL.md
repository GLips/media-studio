---
name: tuning
description: Turn a director’s notes into live controls, audition a passage and bake the signed take.
---

# Tuning a piece

Give each property a base. Write a change as a move with a start on the storyboard clock, a duration and a goal. Compile with `performance` from `#studio`. An interruption inherits the pose and speed at entry. Turn toward camera with `toward(26, 'decreasing', 40)`. Spin a full revolution with `by(360)`.

Name moves so moving one carries what follows. On the roof, the shoe slips after the stick drops. Place the slip at `{move: 'drop', edge: 'end', offset: delay}`. Share the clock with `resolveMoveTimes`. A gesture can return several moves. Repeat it for two waves or another step.

## Rigs

Use `defineRig` for a painted or 3D character. Name its parts and poses. Give each directable joint a part and its range. Bind the joint as a move’s domain. A mark on that joint gives the director a target in the picture. Clapper’s stick turns about its hinge. The heron’s planted foot stays at its spot while the leg bends to reach it. Sample the finished pose for named failures. If the foot misses, show where it landed and carry the requested and achieved points into the bake.

## Rehearsal

Give each `directionBeat` one to three plain-language controls from a `directablePart`. Bind them to the samplers and projectors that draw the shot. Select a beat, change one control and play through its consequences. Drag a curve to pose a moment or a point sideways to retime it. **Show targets** reveals picture handles. Wrap a percentage or delay control with `pinnableCue` to let the director adjust that value while its cue follows the motion. Drag its timeline marker to pin a frame. **Follow the motion** releases the pin and restores the chosen percentage or delay.

Run `studio review tune <project> --audit`. Audition the extremes with sound. Compare the checked frame at its cue and read `--json` before baking. After a control changes, check the carry receipt for both the draft and kept takes.
