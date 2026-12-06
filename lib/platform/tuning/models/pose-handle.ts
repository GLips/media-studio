import type { TuningPoint } from './tuning.ts';

type Stop = { at: TuningPoint; value: number };

export function nearestOnPath(stops: readonly Stop[], to: TuningPoint, current: number, aspect: number) {
  let nearest = current, distance = Infinity;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1], b = stops[i];
    const dx = (b.at.x - a.at.x) * aspect, dy = b.at.y - a.at.y;
    const x = (to.x - a.at.x) * aspect, y = to.y - a.at.y;
    const length2 = dx * dx + dy * dy;
    if (length2 === 0) continue;
    const t = Math.max(0, Math.min(1, (x * dx + y * dy) / length2));
    const d = (x - t * dx) ** 2 + (y - t * dy) ** 2;
    const value = a.value + t * (b.value - a.value);
    if (d < distance || (d === distance && Math.abs(value - current) < Math.abs(nearest - current))) {
      nearest = value;
      distance = d;
    }
  }
  return nearest;
}
