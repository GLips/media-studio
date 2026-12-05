/** Repeat the signed last gesture, or halve the distance back toward its start. Supply the same gesture on repeats. */
export function tuningStrideValue(action: 'further' | 'back-off', current: number, gesture: { from: number; to: number },
  bounds: { min: number; max: number; step?: number }): number {
  const { min, max, step } = bounds;
  const delta = action === 'further' ? gesture.to - gesture.from : (gesture.from - current) / 2;
  if (step === undefined) return Math.max(min, Math.min(max, current + delta));
  const ticks = Math.sign(delta) * Math.max(1, Math.round(Math.abs(delta / step)));
  const index = Math.max(0, Math.min(Math.floor((max - min) / step + 1e-8), Math.round((current - min) / step) + ticks));
  return Math.min(max, min + step * index);
}
