import type { ResolvedTuning } from '#lib/platform/tuning/models/tuning.ts';

type Clock = Pick<ResolvedTuning<unknown>, 'magnets' | 'frames' | 'fps'>;

/** Both takes advance in real time from the last shared cue before the join. The shorter take parks at its end. */
export function tuningComparedFrame(frame: number, master: Clock, follower: Clock, join: number): number {
  if (master === follower) return Math.max(0, Math.min(master.frames - 1, Math.round(frame)));
  const anchor = master.magnets.filter(tick => tick.kind === 'cue' && tick.frame < join)
    .toSorted((a, b) => b.frame - a.frame)
    .map(tick => ({ master: tick.frame, other: follower.magnets.find(other => other.kind === 'cue' && other.label === tick.label)?.frame }))
    .find(cue => cue.other !== undefined);
  const elapsed = (frame - (anchor?.master ?? 0)) / master.fps;
  return Math.max(0, Math.min(follower.frames - 1, Math.round((anchor?.other ?? 0) + elapsed * follower.fps)));
}
