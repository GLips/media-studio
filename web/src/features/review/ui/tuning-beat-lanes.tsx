import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { reviewTimelineVisibleFrames, reviewTimelineXOf, type ReviewTimelineView } from '#lib/output/review/models/review-timeline-geometry.ts';
import type { TuningBeat } from '#lib/platform/tuning/models/tuning.ts';
import type { TuningLanesProps } from './tuning-lane-clock.ts';
import { laneStyles as s } from './tuning-lane-styles.ts';
import { tuningTime } from './tuning-time.ts';

/** Overlapping moments remain separately selectable at their actual times. */
export function TuningBeatLanes({dock, view}: {dock: TuningLanesProps; view: ReviewTimelineView}) {
  const end = view.start + reviewTimelineVisibleFrames(view);
  const beats = dock.resolved.beats?.filter(b => b.from < end && b.end > view.start).toSorted((a,b) => a.from-b.from) ?? [];
  const x = (frame: number) => reviewTimelineXOf(view,frame);
  const display = (b: TuningBeat) => {
    const width = Math.max(1,Math.min(view.width,x(b.end))-Math.max(0,x(b.from)));
    const labelWidth = Math.min(view.width,Math.max(width,Math.min(148,16+b.label.length*7)));
    const left = Math.min(view.width-labelWidth,Math.max(0,x(b.from)));
    return {left, labelWidth, width};
  };
  const rows: TuningBeat[][] = [];
  for (const beat of beats) {
    const free = rows.find(row => {
      const last = display(row[row.length-1]);
      return last.left + last.labelWidth <= display(beat).left;
    });
    if (free) free.push(beat);
    else rows.push([beat]);
  }
  return rows.map((row, i) => <Box key={row[0].id} {...stylex.props(s.row, s.beatRow)}>
    <Box fz="sm" {...stylex.props(s.count)}>{i === 0 && 'Beats'}</Box>
    <Box {...stylex.props(s.track, s.beatTrack)}>
      {row.map(b => {
        const active = b.id === dock.beat?.id, {left, labelWidth, width} = display(b);
        const changed = dock.beforeEdit?.beats?.find(old => old.id === b.id);
        const moved = changed && (changed.from !== b.from || changed.end !== b.end);
        const span = `${tuningTime(b.from,dock.resolved.fps)} – ${tuningTime(b.end,dock.resolved.fps)}`;
        return <UnstyledButton key={b.id} aria-label={`Direct ${b.label}, ${span}`} title={`${b.label} · ${span}`}
          aria-pressed={active} onClick={() => dock.onBeat?.(b)} fz="xs"
          {...stylex.props(s.beat, active && s.activeBeat, !active && moved && s.changedBeat,
            s.span(left+'px',labelWidth+'px'))}>
            {b.label}<Box component="span" aria-hidden {...stylex.props(s.beatDuration,s.span((Math.max(0,x(b.from))-left)+'px',width+'px'))}/>
          </UnstyledButton>;
      })}
      <Box {...stylex.props(s.playhead,s.at(x(dock.frame)+'px'))}/>
    </Box>
  </Box>);
}
