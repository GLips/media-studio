// previs.ts: a previs scene's clip as generated/previs-clips.ts lists it, shared by the composition (Video.tsx) and
// the clip player (previs.tsx). Where a scene's blockout render starts and what `studio gen video` asks for are the
// laid video's (lib/picture/video/studio/video-timeline-report.ts). Clip time is blockout time less the span's `from`.

import { pinnedSourceTime } from '#lib/footage/capture/studio/take.ts';

/** One scene's previs clip, as generated/previs-clips.ts lists it. */
export type PrevisClip = { src: string; from: number; duration: number };

/** The retime's straight stretches over scene seconds [from, to): where each starts in the clip and its speed. */
export function previsClipStretches(pins: readonly (readonly [number, number])[], duration: number, from: number, to: number) {
  const [s0, k0] = pins[0], [sn, kn] = pins[pins.length - 1];
  // Before the first pin and after the last the clip runs at speed 1, held at its ends: those holds are breaks too.
  const breaks = [from, s0 - k0, ...pins.map(([s]) => s), sn + duration - kn, to].filter(t => t >= from && t <= to).toSorted((a, b) => a - b);
  const stretches: { from: number; to: number; source: number; rate: number }[] = [];
  for (let i = 1; i < breaks.length; i++) {
    const a = breaks[i - 1], b = breaks[i];
    if (b - a < 1e-6) continue;
    const source = pinnedSourceTime(pins, a, duration);
    stretches.push({ from: a, to: b, source, rate: (pinnedSourceTime(pins, b, duration) - source) / (b - a) });
  }
  return stretches;
}
