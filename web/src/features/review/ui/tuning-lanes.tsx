import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useHotkeys } from '@tanstack/react-hotkeys';
import { Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { reviewTimelineFrameAt, reviewTimelineVisibleFrames, reviewTimelineXOf } from '#lib/output/review/models/review-timeline-geometry.ts';
import { tuningLaneAt, tuningNudge, visibleTuningTracks, type TuningLanesProps } from './tuning-lane-clock.ts';
import { TuningSelectedLane } from './tuning-selected-lane.tsx';
import { TuningLaneCurve } from './tuning-lane-curve.tsx';
import { laneStyles as s } from './tuning-lane-styles.ts';
import { TuningLoopRuler } from './tuning-loop-ruler.tsx';
import { markedLoop, proposedLoop } from './tuning-loop.ts';
import { TuningPanelDivider } from './tuning-panel-divider.tsx';
import { tuningTime } from './tuning-time.ts';
import { useTuningLaneGesture } from './use-tuning-lane-gesture.ts';
import { useTuningTimelineView } from './use-tuning-timeline-view.ts';

export function TuningLanes(dock: TuningLanesProps) {
  const { resolved, knobs, transport } = dock;
  const knob = knobs.find(k => k.id === dock.selected);
  const lane = useMemo(() => knob && tuningLaneAt(knob, resolved), [knob, resolved]);
  const edge = lane?.grip;
  const resolve = dock.resolve;
  const steps = useMemo(() => !knob || !edge ? [] : [-1, 1].map(direction => ({
    word: direction < 0 ? 'Earlier' : 'Later',
    sample: tuningNudge(resolved, resolve, knob.id, edge.frame, direction),
  })), [knob, edge, resolved, resolve]);
  const [snap, setSnap] = useState('none');
  const references = [...new Set(resolved.magnets.map(m => m.kind))];
  const magnet = references.find(kind => kind === snap) ?? false;
  const frames = resolved.frames;
  const scene = dock.contextLanes?.find(row => row.label === 'Scenes')?.intervals.find(i => i.from <= transport.locatedAt && transport.locatedAt < i.end);
  const everywhere = lane?.intervals.length === 1 && lane.intervals[0].from === 0 && lane.intervals[0].end === frames;
  const intervals = scene && (!lane || everywhere) ? [scene] : lane?.intervals ?? [];
  const proposal = proposedLoop(intervals, transport.locatedAt, resolved.fps, resolved.frames);
  const scope = (dock.groupId ?? dock.selected ?? 'timeline') + '/' + Math.max(0, intervals.findIndex(i => i.end > proposal.from && i.from <= proposal.end));
  const {propose} = transport;
  const {from, end} = proposal;
  useEffect(() => { propose(scope, {from, end}); }, [scope, from, end, propose]);
  const {view: liveView, attachAxis, attachSurface, zoom, fit, pan} = useTuningTimelineView(frames, scope, proposal, transport.region, dock.frame, transport.playing && !transport.looping);
  const gesture = useTuningLaneGesture(dock, liveView);
  const view = gesture.frozenView ?? liveView;
  const visible = reviewTimelineVisibleFrames(view), last = view.start + visible;
  const tracks = useMemo(() => visibleTuningTracks(resolved.tracks, dock.contextLanes, view.start, last),
    [resolved.tracks, dock.contextLanes, view.start, last]);
  const [height, setHeight] = useState(220);
  const mark = (key: 'from' | 'end') => transport.setRegion(markedLoop(transport.region, key, dock.frame));
  useHotkeys(dock.shortcutsEnabled ? [
    {hotkey: 'I', callback: () => mark('from'), options: {meta: {group: 'timeline', name: 'Set loop in'}}},
    {hotkey: 'O', callback: () => mark('end'), options: {meta: {group: 'timeline', name: 'Set loop out'}}},
    {hotkey: '=', callback: () => zoom(2), options: {meta: {group: 'timeline', name: 'Zoom in'}}},
    {hotkey: '-', callback: () => zoom(.5), options: {meta: {group: 'timeline', name: 'Zoom out'}}},
    {hotkey: '0', callback: () => fit('whole'), options: {meta: {group: 'timeline', name: 'Fit video'}}},
    {hotkey: 'F', callback: () => fit('loop'), options: {meta: {group: 'timeline', name: 'Fit loop'}}},
  ] : []);
  const x = (frame: number) => reviewTimelineXOf(view, frame);
  return <Box component="section" ref={attachSurface} aria-label="Timeline" {...stylex.props(s.group, s.sized(height))}>
    <TuningPanelDivider axis="height" value={height} min={132} max={Math.max(160, (typeof window === 'undefined' ? 800 : window.innerHeight) * .43)} onChange={setHeight} label="Timeline height"/>
    <Box {...stylex.props(s.heading)}>
      <Box fz="sm" {...stylex.props(s.title)}>Timeline</Box>
      <UnstyledButton title="Set loop in at playhead (I)" aria-keyshortcuts="I" onClick={() => mark('from')} {...stylex.props(s.tool)}>In {tuningTime(transport.region.from, resolved.fps)}</UnstyledButton>
      <UnstyledButton title="Set loop out at playhead (O)" aria-keyshortcuts="O" onClick={() => mark('end')} {...stylex.props(s.tool)}>Out {tuningTime(transport.region.end, resolved.fps)}</UnstyledButton>
      <Box {...stylex.props(s.spacer)}/>
      <UnstyledButton aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoom(.5)} {...stylex.props(s.tool)}><Minus size={15}/></UnstyledButton>
      <UnstyledButton aria-label="Zoom in" title="Zoom in (=)" onClick={() => zoom(2)} {...stylex.props(s.tool)}><Plus size={15}/></UnstyledButton>
      <UnstyledButton title="Zoom to loop (F)" onClick={() => fit('loop')} {...stylex.props(s.tool)}>Fit loop</UnstyledButton>
      {knob && <UnstyledButton onClick={() => fit('selection')} {...stylex.props(s.tool)}>Fit selection</UnstyledButton>}
      <UnstyledButton title="Fit video (0)" onClick={() => fit('whole')} {...stylex.props(s.tool)}>Fit video</UnstyledButton>
    </Box>
    <Box {...stylex.props(s.timelineRows)}>
      <TuningLoopRuler view={view} fps={resolved.fps} transport={transport} attach={attachAxis}/>
      {tracks.map(row => <Box key={`${row.project ? 'project' : 'context'}/${row.label}`} {...stylex.props(s.row)}>
        <Box fz="sm" {...stylex.props(s.count)}>{row.label}</Box>
        <Box {...stylex.props(s.track)} onClick={e => dock.onSeek(reviewTimelineFrameAt(view, e.clientX - e.currentTarget.getBoundingClientRect().left))}>
          {row.intervals.map(i => {
            const left = Math.max(0, x(i.from)), width = Math.max(1, Math.min(view.width, x(i.end)) - left);
            return <Box component="span" key={i.from + '/' + i.end + '/' + i.label} title={`${i.label} · ${tuningTime(i.from, resolved.fps)}`}
              fz="xs" {...stylex.props(s.landmark, row.project && s.projectInterval, s.span(`${left}px`, `${width}px`))}>{width >= 20 ? i.label : ''}</Box>;
          })}
          <Box {...stylex.props(s.playhead, s.at(`${x(dock.frame)}px`))}/>
        </Box>
      </Box>)}
      {knob && lane && <TuningSelectedLane dock={dock} knob={knob} lane={lane} view={view} gesture={gesture} snap={magnet}/>}
      {knob && lane && knob.editor.view === 'curve' && <TuningLaneCurve dock={dock} knob={knob} lane={lane} gesture={gesture}/>}
    </Box>
    {view.zoom > 1 && <Box {...stylex.props(s.row, s.overviewRow)}>
      <Box fz="xs" {...stylex.props(s.count)}>Scroll</Box>
      <Box component="input" type="range" aria-label="Scroll timeline" aria-valuetext={tuningTime(view.start, resolved.fps)}
        min={0} max={Math.ceil(frames - visible)} value={Math.round(view.start)}
        onChange={e => pan(Number(e.currentTarget.value))} {...stylex.props(s.pan)}/>
    </Box>}
    {knob && edge && <Box {...stylex.props(s.field)}>
      <Box fz="sm" {...stylex.props(s.mono)}>{gesture.readout ?? `${knob.label} · ${tuningTime(edge.frame, resolved.fps)}`}</Box>
      {steps.map(({ word, sample: step }) => <UnstyledButton key={word} disabled={dock.disabled || step.frame === edge.frame}
        {...stylex.props(s.tool)} onClick={() => {dock.onBegin(knob.id); dock.onPreview(step.values, step.frame); dock.onLand(step.values, knob.id);}}>
        {word}</UnstyledButton>)}
      {references.length > 0 && <Box component="select" aria-label="Snap timing to" value={magnet || 'none'}
        onChange={e => setSnap(e.currentTarget.value)} {...stylex.props(s.gain)}>
        <option value="none">Drag freely</option>
        {references.map(kind => <option key={kind} value={kind}>Snap to {kind}s</option>)}
      </Box>}
      {dock.stride}
    </Box>}
  </Box>;
}
