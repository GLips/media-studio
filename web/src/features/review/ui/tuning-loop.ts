/** Inclusive playback marks. Authored lane intervals use an exclusive end. */
export type TuningLoop = { from: number; end: number };

export const clampTuningFrame = (frame: number, frames: number) => Math.max(0, Math.min(frames - 1, Math.round(frame)));

export function boundedLoop(range: TuningLoop, frames: number): TuningLoop {
  const from = clampTuningFrame(range.from, frames);
  return { from, end: Math.max(from, clampTuningFrame(range.end, frames)) };
}

export function markedLoop(range: TuningLoop, edge: 'from' | 'end', frame: number): TuningLoop {
  return edge === 'from' ? { from: frame, end: Math.max(frame, range.end) } : { from: Math.min(range.from, frame), end: frame };
}

/** Include the lead-in and the reaction, choosing the closest appearance when a value travels. */
export function proposedLoop(intervals: readonly { from: number; end: number }[], at: number, fps: number, frames: number) {
  const distance = (span: { from: number; end: number }) => Math.max(0, span.from - at, at - span.end + 1);
  const nearest = intervals.reduce((best, next) => distance(next) < distance(best) ? next : best, intervals[0]);
  const pad = Math.max(1, Math.round(fps * .4));
  return boundedLoop(nearest ? { from: nearest.from - pad, end: nearest.end - 1 + pad } : { from: at - fps, end: at + fps }, frames);
}

/** Retain elapsed time across a wrap, even when the browser delivers several frames in one tick. */
export function loopFrameAt(origin: number, elapsedFrames: number, range: TuningLoop) {
  const length = range.end - range.from + 1;
  const entry = elapsedFrames < 0 ? range.end : range.from;
  const first = origin < range.from || origin > range.end ? entry : origin;
  const offset = (first - range.from + elapsedFrames) % length;
  return range.from + (offset < 0 ? offset + length : offset);
}
