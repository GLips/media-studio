// playblast-exposures.ts: a playblast's acting marks (acting-marks.ts) read as exposures, for its strip: each actor's
// run of frames showing one drawing, the score rows and failures behind it, and the crop of the picture the actor
// plays in. Pure.

import type { ActingFailure, ActingFrameMark, ActingPoint } from '#lib/picture/film/models/acting-marks.ts';

/** A box in the video's pixels. */
export type PlayblastBox = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/** One drawing an actor holds: frames `from`–`to` (inclusive) of the video, and what its first frame was marked. */
export type PlayblastExposure = {
  readonly exposure: string;
  readonly from: number;
  readonly to: number;
  readonly rows: Readonly<Record<string, string>>;
  /** Every finding any of its frames reported, once each. */
  readonly failures: readonly ActingFailure[];
  /** Each tracked part's place on each of its frames, in frame order. */
  readonly parts: Readonly<Record<string, readonly ActingPoint[]>>;
};

/** An actor's take: its exposures in order, and the crop its every frame's bounds fit in. */
export type PlayblastActorTake = { readonly actor: string; readonly exposures: readonly PlayblastExposure[]; readonly crop: PlayblastBox };

/** How much room a crop leaves around the actor's bounds, as a share of their larger side. */
const CROP_MARGIN = 0.12;

/**
 * Each actor's take on each stage from `marks`, the frames' marks in any order, in the order they first appear. Frames in a
 * row sharing an exposure token are one exposure; the token coming back after another starts a new one. The crop is
 * every frame's bounds together, a margin around them, kept within `video`.
 */
export function playblastActorTakes(marks: readonly ActingFrameMark[], video: { width: number; height: number }): PlayblastActorTake[] {
  // A frame drawn again (a chunk retried) reports again: its last report stands. Two stages (a crossfade's) are two takes.
  const byTake = new Map<string, Map<number, ActingFrameMark>>();
  for (const mark of marks) {
    const take = `${mark.stage}\n${mark.actor}`;
    byTake.set(take, (byTake.get(take) ?? new Map<number, ActingFrameMark>()).set(mark.frame, mark));
  }
  return [...byTake.values()].map((frames) => {
    const { actor } = frames.values().next().value!;
    const ordered = [...frames.values()].toSorted((a, b) => a.frame - b.frame);
    const runs: ActingFrameMark[][] = [];
    for (const mark of ordered) {
      const run = runs.at(-1), last = run?.at(-1);
      if (run && last && last.exposure === mark.exposure && last.frame === mark.frame - 1) run.push(mark);
      else runs.push([mark]);
    }
    return { actor, exposures: runs.map(exposureOf), crop: cropOf(ordered.map((mark) => mark.box), video) };
  });
}

function exposureOf(run: readonly ActingFrameMark[]): PlayblastExposure {
  const [first] = run, failures = new Map<string, ActingFailure>();
  for (const finding of run.flatMap((mark) => mark.failures ?? [])) failures.set(`${finding.severity ?? 'error'}\n${finding.part}\n${finding.text}`, finding);
  const names = [...new Set(run.flatMap((mark) => Object.keys(mark.parts)))];
  return {
    exposure: first.exposure, from: first.frame, to: run.at(-1)!.frame, rows: first.rows ?? {}, failures: [...failures.values()],
    parts: Object.fromEntries(names.map((name) => [name, run.flatMap((mark) => (mark.parts[name] ? [mark.parts[name]] : []))])),
  };
}

function cropOf(boxes: readonly PlayblastBox[], { width, height }: { width: number; height: number }): PlayblastBox {
  const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
  const margin = CROP_MARGIN * Math.max(x1 - x0, y1 - y0);
  const left = Math.max(0, Math.floor(x0 - margin)), top = Math.max(0, Math.floor(y0 - margin));
  const right = Math.min(width, Math.ceil(x1 + margin)), bottom = Math.min(height, Math.ceil(y1 + margin));
  return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
}
