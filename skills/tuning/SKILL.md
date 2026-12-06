---
name: tuning
description: Turn a director’s notes into live controls, audition a passage and bake the signed take.
---

# Tuning a piece

Write each change as a move. Give it a start on the storyboard clock, a duration and a goal. Compile the moves with `performance` from `#studio` and sample it wherever the picture reads that property. An interruption inherits the pose and speed at entry. A turn toward camera can use `toward(26, 'decreasing', 40)`. The direction and stop bound the easing and incoming motion. It holds if he has already passed the target. A full revolution uses `by(360)`. The rig applies its standing joint limits to the final pose.

Name a move to time something from it. On the roof, the shoe slips after the stick drops. A placement such as `{ move: 'drop', edge: 'end', offset: delay }` carries the slip when the drop moves. Share that clock across objects with `resolveMoveTimes`. A brush wave is a function that returns a sequence of moves. Repeating it twice puts two waves in the picture. Physics, brush marks and held drawings supply the underlying picture.

Declare the parts with `directablePart`. Give each `directionBeat` one to three controls the director can recognize. **Painting** offers starting direction. **Whip around** sets the turn time. **Wave** sets the number of greetings. Bind the editable properties to the same samplers, exposure clocks and projectors used to draw them.

Select a beat, change one control and play through its consequences. Drag the curve to pose a moment and drag a point sideways to retime it. Use **Show targets** to pose a handle on the picture. **Follow the motion** releases a timing pin. Run `studio review tune <project> --audit`, audition the sweep with sound, and compare the checked frame at its cue. Read `--json` before baking. When controls move, check the carry receipt for both the draft and the kept takes.
