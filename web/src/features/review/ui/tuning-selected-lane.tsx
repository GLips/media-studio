import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import type { TuningKnob, TuningResolvedLane } from '#lib/platform/tuning/models/tuning.ts';
import { reviewTimelineVisibleFrames, reviewTimelineXOf, type ReviewTimelineView } from '#lib/output/review/models/review-timeline-geometry.ts';
import { colors } from '#web/shared/ui/theme.stylex.ts';
import type { TuningLanesProps } from './tuning-lane-clock.ts';
import { TuningLaneEdge } from './tuning-lane-edge.tsx';
import { laneStyles as s } from './tuning-lane-styles.ts';
import { tuningTime } from './tuning-time.ts';
import type { TuningLaneGesture } from './use-tuning-lane-gesture.ts';

type Props = {
  dock: TuningLanesProps; knob: TuningKnob; lane: TuningResolvedLane; view: ReviewTimelineView;
  gesture: TuningLaneGesture; snap: TuningLanesProps['resolved']['magnets'][number]['kind'] | false;
};

/** The cue and its movable edge share the ruler's frame scale and origin. */
export function TuningSelectedLane({ dock, knob, lane, view, gesture, snap }: Props) {
  const frames = reviewTimelineVisibleFrames(view), start = view.start, end = start + frames;
  const at = (frame: number) => `${reviewTimelineXOf(view, frame)}px`;
  const previous = dock.previousEdge ?? dock.baseline.lanes.find(l => l.id === knob.id)?.grip?.frame;
  return <Box aria-label={`${knob.label} lane`} {...stylex.props(s.row)}>
    <Box fz="sm" {...stylex.props(s.nameText)} title={knob.label}>{knob.label}</Box>
    <Box {...stylex.props(s.track)}>
      {lane.intervals.filter(i => i.from < end && i.end > start).map(i =>
        <UnstyledButton key={i.from+'-'+i.end} aria-label={`${knob.label}, ${tuningTime(i.from, dock.resolved.fps)} to ${tuningTime(i.end, dock.resolved.fps)}`}
          title={`${knob.label} · Double-click to loop`}
          onClick={e => {
            if (e.detail === 0 && dock.motionEnabled) dock.transport.playLoop({from: i.from, end: i.end - 1});
            else dock.transport.locate(i.from);
          }}
          onDoubleClick={() => { if (dock.motionEnabled) dock.transport.playLoop({from: i.from, end: i.end - 1}); }} {...stylex.props(s.band, s.span(at(i.from), `${100 * (i.end-i.from)/frames}%`))}/>)}
      {lane.curve && <svg aria-hidden="true" viewBox={`${start} 0 ${frames} 20`} preserveAspectRatio="none" {...stylex.props(s.curve)}>
        <polyline points={lane.curve.map(p => `${p.frame},${17 - p.value * 14}`).join(' ')} fill="none" stroke={colors.cream} vectorEffect="non-scaling-stroke" />
      </svg>}
      <Box {...stylex.props(s.playhead, s.at(at(dock.frame)))} />
      {lane.grip && previous !== undefined && <Box {...stylex.props(s.ghost,s.at(at(previous)))}/>}
      {lane.grip && (lane.grip.frame >= start && lane.grip.frame <= end || gesture.activeId === knob.id) && <TuningLaneEdge dock={dock} frame={lane.grip.frame}
        knob={knob} window={{start, frames}} gesture={gesture} snap={snap} />}
    </Box>
  </Box>;
}
