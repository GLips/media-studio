import { Box, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { REVIEW_READOUT_CHAR_PX, reviewTimelineFrameAt, reviewTimelineVisibleFrames, reviewTimelineXOf, type ReviewTimelineView } from '#lib/output/review/models/review-timeline-geometry.ts';
import type { PerformanceLane } from '#lib/platform/tuning/models/tuning-performance.ts';
import { colors } from '#web/shared/ui/theme.stylex.ts';
import { TuningLaneEdge } from './tuning-lane-edge.tsx';
import type { TuningLanesProps } from './tuning-lane-clock.ts';
import { laneStyles as s } from './tuning-lane-styles.ts';
import { tuningTime } from './tuning-time.ts';
import type { TuningLaneGesture } from './use-tuning-lane-gesture.ts';

type Props = { lane: PerformanceLane; dock: TuningLanesProps; view: ReviewTimelineView; gesture: TuningLaneGesture };

/** Space the beat names vertically when their actual frames nearly coincide; their stems stay on the ruler. */
function labelRows(lane: PerformanceLane, view: ReviewTimelineView, active?: string) {
  const rowEnds: number[] = [];
  const markers = lane.beats.flatMap(beat => {
    const x = reviewTimelineXOf(view, beat.frame);
    if ((x < 0 || x >= view.width) && !(active && active === beat.drag?.knob)) return [];
    const free = rowEnds.findIndex(end => end <= x);
    const row = free < 0 ? rowEnds.length : free;
    rowEnds[row] = x + (beat.label.length + 2) * REVIEW_READOUT_CHAR_PX;
    return [{ beat, x, row }];
  });
  return { markers, rows: rowEnds.length };
}

export function TuningPerformanceLane({ lane, dock, view, gesture }: Props) {
  const { curve } = lane;
  const { markers, rows } = labelRows(lane, view, gesture.activeId);
  const visible = reviewTimelineVisibleFrames(view);
  const y = (value: number) => curve ? 40 - 36 * Math.max(0, Math.min(1, (value - curve.min) / (curve.max - curve.min))) : 22;
  const x = (frame: number) => reviewTimelineXOf(view, frame);
  const inPassage = dock.frame >= lane.beats[0].frame && dock.frame <= lane.beats[lane.beats.length - 1].frame;
  const readout = inPassage && curve ? `${Number(curve.sample(dock.frame).toFixed(1))}${curve.unit ?? ''}` : undefined;
  const dragging = markers.some(({beat}) => beat.drag && gesture.activeId === beat.drag.knob);
  return <Box aria-label={lane.label} {...stylex.props(s.row)}>
    <Box>
      <Text size="sm">{lane.label}</Text>
      {curve && <Text size="xs" c="dimmed">{curve.label} {readout}</Text>}
      {dragging && gesture.readout && <Text size="xs" aria-live="polite">{gesture.readout}</Text>}
    </Box>
    <Box {...stylex.props(s.track, s.performanceTrack(rows))}>
      <Box {...stylex.props(s.markerRows(rows))}>
        {markers.map(({beat, row, x: left}) => {
          const knob = beat.drag && dock.knobs.find(k => k.id === beat.drag?.knob);
          if (knob) return <TuningLaneEdge key={beat.id} dock={dock} knob={knob} frame={beat.frame} snap={false}
            gesture={gesture} window={{frames: visible, start: view.start}}
            marker={{ label: beat.label, row, limits: beat.drag?.limits, address: { performance: lane.id, beat: beat.id, values: dock.values } }} />;
          return <UnstyledButton fz="xs" key={beat.id} title={`${beat.label} · ${tuningTime(beat.frame, dock.resolved.fps)}`}
            aria-label={`Go to ${beat.label}`} onClick={() => dock.onSeek(beat.frame)}
            {...stylex.props(s.beatMarker(row), s.fixedBeat, s.at(`${left}px`))}>{beat.label}</UnstyledButton>;
        })}
      </Box>
      <Box {...stylex.props(s.causePlot)} onClick={e => dock.onSeek(reviewTimelineFrameAt(view, e.clientX - e.currentTarget.getBoundingClientRect().left))}>
        <svg role="img" aria-label={curve?.label ?? lane.label} viewBox={`0 0 ${view.width} 44`} preserveAspectRatio="none" {...stylex.props(s.curve)}>
          {curve && <polyline points={curve.points.map(point => `${x(point.frame)},${y(point.value)}`).join(' ')}
            stroke={colors.cream} strokeWidth={1.8} fill="none" vectorEffect="non-scaling-stroke" />}
          {markers.map(({beat, x: left}) => {
            const at = curve ? y(curve.sample(beat.frame)) : 22;
            return <g key={beat.id}><line x1={left} x2={left} y1={0} y2={at} stroke={colors.mark} strokeDasharray="2 2" />
              <circle cx={left} cy={at} r={3} fill={colors.laneA} stroke={colors.cream} /></g>;
          })}
        </svg>
      </Box>
      <Box {...stylex.props(s.playhead, s.at(`${x(dock.frame)}px`))} />
    </Box>
  </Box>;
}
