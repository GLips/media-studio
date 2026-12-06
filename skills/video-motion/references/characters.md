# Directing a character

Write moves on the scene’s frame clock. Give each move a goal in the cast’s vocabulary. Compile the moves once with `compileCueScore(clock, cast, moves)`, then draw `score.sample(s.t)`. The camera can follow each shutter exposure while the actor holds a cel.

```ts
const score = compileCueScore(clock, cast, [
  { id: 'notice', at: { cue: 'call' }, duration: 4, to: { expression: 'curious' } },
  { at: { move: 'notice', edge: 'end' }, duration: 8,
    to: { set: { turn: toward(26, 'decreasing', 40), gaze: 'lens' } } },
]);
```

A named pose or expression supplies a drawing. A move can also place the actor, change the camera, switch looks and palettes, or address individual controls through `set`. Angular controls take `toward(target, direction, maxTravel?)` or a literal displacement such as `by(360)`. Moving a named beat carries moves attached to its start or end.

A character can supply a recipe through `to: { move: { name, align, rate } }`. Align a contact marker with its storyboard cue. A live clip reads its own footage time and directs its weight with moves. Give the entrance zero frames when the clip supplies its own fade. Other actor controls can keep moving while it plays.

The character’s exposure sheet determines when an eye, glove or body drawing appears. Columns can draw on ones or twos, hold a drawing, or follow the body a few frames late. The root column exposes the actor’s position with its body so a planted sole stays planted. A passing pose is another move attached to the action it follows.

Use `studio playblast <project> --scene <id>` to inspect the contact and reaction together.
