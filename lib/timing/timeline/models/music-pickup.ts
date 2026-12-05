import type { BeatGrid } from './beat-grid.ts';

/** Replace the head of a fitted track. Both lengths are relative to the musical section's start. */
export type MusicPickup = { sourceSeconds: number; seconds: number };

/** Map an instant in the source to the replacement clock, preserving all intervals after the seam. */
export function pickupTime(sourceTime: number, pickup?: MusicPickup): number {
  if (!pickup) return sourceTime;
  return sourceTime < pickup.sourceSeconds
    ? sourceTime * pickup.seconds / pickup.sourceSeconds
    : pickup.seconds + (sourceTime - pickup.sourceSeconds);
}

/** Apply the replacement to the continuous grid, including fractional beats on either side of the source seam. */
export function pickupBeatGrid(grid: BeatGrid, pickup: MusicPickup, duration: number): BeatGrid {
  const { sourceSeconds, seconds } = pickup;
  if (!(Number.isFinite(seconds) && seconds > 0 && sourceSeconds > 0 && sourceSeconds < duration)) {
    throw new Error('Give the pickup a positive length and a restart inside the fitted recording');
  }
  const at = (beat: number) => pickupTime(grid.at(beat), pickup);
  return { ...grid, at, frame: (beat, fps) => Math.round(at(beat) * fps),
    beatOf: time => grid.beatOf(time < seconds ? time * sourceSeconds / seconds : sourceSeconds + (time - seconds)),
  };
}
