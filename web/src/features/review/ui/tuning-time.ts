/** Seconds on the tuning transport, including fractional steps between settings. */
export function tuningTime(frame: number, fps: number) {
  return `${Number((frame / fps).toFixed(2))} s`;
}

/** A beat on a single drawing has one seek point. Longer passages show their full span. */
export function tuningSpan(from: number, end: number, fps: number) {
  if (end <= from + 1) return tuningTime(from, fps);
  return `${Number((from / fps).toFixed(2))}–${tuningTime(end, fps)}`;
}
