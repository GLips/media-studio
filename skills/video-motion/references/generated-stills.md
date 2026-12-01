# Generated stills

A still nothing drawn or captured gives (title-card art, a background, a physical product's shot, a concept icon) is
generated with `studio gen image <p> "<prompt>" --name <name>`, never a product's UI. It's paid and cached by
request, so settle the prompt before re-running.

- Hand it what's real: the product's own photo or capture crop as `--ref`, and brand colours as hex in the prompt.
- Keep the default model unless the job needs another; `studio gen image --help` says which model does what.
- Pass `--aspect 16:9` for a full-frame still; it still won't be exactly 1920×1080, so fill the frame with
  `objectFit: 'cover'`.
- Look at it before using it: colours drift from the hex asked for, and a product shot can invent parts.
- **Putting 3D on it**: match its camera with `matchPictureCamera` (`#studio`), never guess one. Mark, in the
  picture's px, two or more lines running away (kerbs, rooflines) and two or three objects of known size (a door
  ≈ 2.1 m, a barrel ≈ 0.9 m); `level: true` when its uprights stand parallel, as generated ones do. It returns the
  `ShotCamera` a `ThreeStage` takes, and `fit` says where the picture disagrees with itself. Place a subject by its
  ground spot in metres: `pictureGroundToScreen` gives its px and px per metre. A guessed `fov` moves things nearer
  or further, not bigger where they stand.
