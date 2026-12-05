import { tuningTime } from './tuning-time.ts';
import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useState } from 'react';
import type { TuningKnob, TuningResolvedLane } from '#lib/platform/tuning/models/tuning.ts';
import { colors } from '#web/shared/ui/theme.stylex.ts';
import type { TuningLanesProps } from './tuning-lane-clock.ts';
import { TuningLaneEdge } from './tuning-lane-edge.tsx';
import { laneStyles as s } from './tuning-lane-styles.ts';
import type { TuningLaneGesture } from './use-tuning-lane-gesture.ts';

type Props = {
  dock: TuningLanesProps; knob: TuningKnob; lane: TuningResolvedLane;
  gesture: TuningLaneGesture; snap: TuningLanesProps['resolved']['magnets'][number]['kind'] | false;
};

/** The explicit index gives the selected knob a magnified clock, including its separated appearances. */
export function TuningSelectedLane({ dock, knob, lane, gesture, snap }: Props) {
  const [window, setWindow] = useState({ zoom: 1, start: 0 });
  const whole = gesture.frozenFrames ?? dock.resolved.frames;
  const frames = whole / window.zoom;
  const start = Math.min(window.start, whole - frames);
  const end = start + frames;
  const at = (frame: number) => `${100 * (frame - start) / frames}%`;
  const visible = (frame: number) => frame >= start && frame < end;
  const previous = dock.previousEdge ?? dock.baseline.lanes.find(l => l.id === knob.id)?.grip?.frame;
  return <Box aria-label={`${knob.label} lane`}>
    <Box {...stylex.props(s.row)}>
      <Box {...stylex.props(s.cluster)}>{knob.label}
        <Box component="select" aria-label="Timeline zoom" value={window.zoom} disabled={!!gesture.activeId}
          onChange={event => {
            const zoom = Number(event.currentTarget.value);
            const pivot = lane.grip?.frame ?? dock.frame;
            setWindow({ zoom, start: Math.max(0, Math.min(whole - whole / zoom, pivot - whole / (zoom * 2))) });
          }} {...stylex.props(s.gain)}>
          {[1, 2, 4].map(n => <option key={n} value={n}>{n === 1 ? 'Fit' : `${n}×`}</option>)}
        </Box>
      </Box>
      <Box {...stylex.props(s.track)}>
        {dock.resolved.magnets.filter(t => t.kind === 'beat' && visible(t.frame)).map(t => <Box key={t.frame} {...stylex.props(s.tick, s.at(at(t.frame)))} />)}
        {lane.intervals.filter(i => i.from < end && i.end > start).map(i => {
          const from = Math.max(i.from, start), to = Math.min(i.end, end);
          return <UnstyledButton key={i.from+'-'+i.end} aria-label={`${knob.label}, ${tuningTime(i.from, dock.resolved.fps)} to ${tuningTime(i.end - 1, dock.resolved.fps)}`}
            onClick={() => dock.onSeek(i.from)} {...stylex.props(s.band, s.span(at(from), `${100 * (to - from) / frames}%`))}/>;
        })}
        {lane.curve && <svg aria-hidden="true" viewBox={`${start} 0 ${frames} 20`} preserveAspectRatio="none" {...stylex.props(s.curve)}>
          <polyline points={lane.curve.map(p => `${p.frame},${17 - p.value * 14}`).join(' ')} fill="none" stroke={colors.cream} vectorEffect="non-scaling-stroke" />
        </svg>}
        {visible(dock.frame) && <Box {...stylex.props(s.playhead, s.at(at(dock.frame)))} />}
        {lane.grip && previous !== undefined && visible(previous) && <Box {...stylex.props(s.ghost,s.at(at(previous)))}/>}
        {lane.grip && (visible(lane.grip.frame) || gesture.activeId === knob.id) && <TuningLaneEdge dock={dock} lane={lane}
          knob={knob} start={start} frames={frames} gesture={gesture} snap={snap} step="Normal" />}
      </Box>
    </Box>
    {window.zoom > 1 && <Box {...stylex.props(s.row)}>
      <Box fz="xs" {...stylex.props(s.count)}>{tuningTime(start, dock.resolved.fps)}–{tuningTime(end - 1, dock.resolved.fps)}</Box>
      <Box component="input" type="range" aria-label="Pan timeline" aria-valuetext={tuningTime(start, dock.resolved.fps)} min={0} max={whole - frames} value={start}
        disabled={!!gesture.activeId} onChange={event => setWindow({ ...window, start: Number(event.currentTarget.value) })} {...stylex.props(s.pan)} />
    </Box>}
  </Box>;
}
