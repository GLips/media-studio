/** Seconds on the tuning transport, including fractional steps between settings. */
export function tuningTime(frame: number, fps: number) {
  return `${Number((frame / fps).toFixed(2))} s`;
}
