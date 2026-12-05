import { Box } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import type { ResolvedTuning } from '#lib/platform/tuning/models/tuning.ts';
import type { VideoDef } from '#lib/picture/video/studio/video.ts';
import { videoPlaysBeatClicks } from '#lib/picture/video/studio/video-timeline-report.ts';
import { colors, spacing } from '#web/shared/ui/theme.stylex.ts';
import type { TuningContextLane } from './tuning-lane-clock.ts';

const styles = stylex.create({
  row: { position: 'relative', height: spacing.rowDense, overflow: 'hidden' },
  landmark: { paddingInlineStart: spacing.tight, fontVariantNumeric: 'tabular-nums' },
  band: (left: string, width: string) => ({ position: 'absolute', left, width, minWidth: '1px', height: '100%', overflow: 'hidden',
    whiteSpace: 'nowrap', borderLeftWidth: '1px', borderLeftStyle: 'solid', borderLeftColor: colors.mark, color: colors.dim }),
});

type Interval = { landmark?: boolean; label: string; from: number; end: number };

/** Place the cuts and sound landmarks from the resolved candidate on the dock's own frame axis. */
export function tuningContextLanes({ piece, frames, magnets }: ResolvedTuning<VideoDef>): TuningContextLane[] {
  const lane = (label: string, intervals: readonly Interval[]) => ({ label, bands: <Box {...stylex.props(styles.row)}>
    {intervals.map(({ label: name, from, end, landmark }) => <Box component="span" key={JSON.stringify([from, end, name])} title={name}
      {...stylex.props(styles.band(`${100 * from / frames}%`, `${100 * (end - from) / frames}%`), landmark && styles.landmark)}>{name}</Box>)}
  </Box> });
  const ticks = (kind: 'beat' | 'word') => magnets.filter(m => m.kind === kind).toSorted((a,b) => a.frame - b.frame)
    .map((m, i, ordered) => ({ landmark: true, label: kind === 'beat' ? m.label.replace(/^Beat /, '') : m.label,
      from: m.frame, end: ordered[i + 1]?.frame ?? frames }));
  const result = [lane('Scenes', piece.timeline.scenes.map(scene => ({ label: scene.id, from: scene.from, end: scene.to })))];
  const speech = ticks('word'), beats = ticks('beat');
  if (speech.length) result.push(lane('Speech', speech));
  if (beats.length) result.push(lane(videoPlaysBeatClicks(piece) ? 'Beat clicks' : 'Beats', beats));
  if (piece.sounds?.length) result.push(lane('Sound', piece.sounds.map((sound, i) => {
    const from = Math.round(sound.at * piece.timeline.fps);
    return { label: String(sound.id ?? i + 1), from, end: from + 1 };
  })));
  return result;
}
