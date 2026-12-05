import type { ResolvedTuning, TuningTrack } from '#lib/platform/tuning/models/tuning.ts';
import type { VideoDef } from '#lib/picture/video/studio/video.ts';
import { videoPlaysBeatClicks } from '#lib/picture/video/studio/video-timeline-report.ts';

/** Landmarks on the candidate clock, so all rows can use the same viewport. */
export function tuningContextLanes({ piece, frames, magnets }: ResolvedTuning<VideoDef>): TuningTrack[] {
  const ticks = (kind: 'beat' | 'word') => magnets.filter(m => m.kind === kind).toSorted((a,b) => a.frame - b.frame)
    .map((m, i, ordered) => ({ label: kind === 'beat' ? m.label.replace(/^Beat /, '') : m.label,
      from: m.frame, end: ordered[i + 1]?.frame ?? frames }));
  const result: TuningTrack[] = [{ label: 'Scenes', intervals: piece.timeline.scenes.map(scene => ({ label: scene.id, from: scene.from, end: scene.to })) }];
  const speech = ticks('word'), beats = ticks('beat');
  if (speech.length) result.push({label: 'Speech', intervals: speech});
  if (beats.length) result.push({label: videoPlaysBeatClicks(piece) ? 'Beat clicks' : 'Beats', intervals: beats});
  if (piece.sounds?.length) result.push({label: 'Sound', intervals: piece.sounds.map((sound, i) => {
    const from = Math.round(sound.at * piece.timeline.fps);
    return { label: String(sound.id ?? i + 1), from, end: from + 1 };
  })});
  return result;
}
