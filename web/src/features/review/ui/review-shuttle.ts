/** J and L start at normal speed in their direction, then double on each separate press. */
export function reviewShuttleRate(current: number, direction: -1 | 1): number {
  return Math.sign(current) === direction ? direction * Math.min(8, Math.abs(current) * 2) : direction;
}
