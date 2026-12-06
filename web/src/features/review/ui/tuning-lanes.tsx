import { Box, Menu, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useStudioHotkeys } from '#web/shared/ui/studio-keymap.ts';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { reviewTimelineFrameAt, reviewTimelineVisibleFrames, reviewTimelineXOf, type ReviewTimelineView } from '#lib/output/review/models/review-timeline-geometry.ts';
import { tuningLaneAt, tuningNudge, visibleTuningTracks, type TuningLanesProps } from './tuning-lane-clock.ts';
import { TuningBeatLanes } from './tuning-beat-lanes.tsx';
import { TuningPartLanes, TuningPropertyRow } from './tuning-object-lanes.tsx';
import { TuningSelectedLane } from './tuning-selected-lane.tsx';
import { TuningLaneCurve } from './tuning-lane-curve.tsx';
import { laneStyles as s } from './tuning-lane-styles.ts';
import { TuningTimelineOverview } from './tuning-timeline-overview.tsx';
import { TuningLoopRuler } from './tuning-loop-ruler.tsx';
import { markedLoop, proposedLoop } from './tuning-loop.ts';
import { TuningPanelDivider } from './tuning-panel-divider.tsx';
import { tuningTime } from './tuning-time.ts';
import { useTuningLaneGesture } from './use-tuning-lane-gesture.ts';
import { useTuningTimelineView } from './use-tuning-timeline-view.ts';

export function TuningLanes(dock: TuningLanesProps) {
  const { resolved, knobs, transport } = dock;
  const knob = !dock.rulerOnly ? knobs.find(k => k.id === dock.selected) : undefined;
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
  const frames = dock.timelineFrames ?? resolved.frames;
  const scene = dock.contextLanes?.find(row => row.label === 'Scenes')?.intervals.find(i => i.from <= transport.locatedAt && transport.locatedAt < i.end);
  const everywhere = lane?.intervals.length === 1 && lane.intervals[0].from === 0 && lane.intervals[0].end === frames;
  const beat = dock.rulerOnly ? undefined : dock.beat;
  const contextIntervals = scene && (!lane || everywhere) ? [scene] : lane?.intervals ?? [];
  const intervals = beat ? [beat] : contextIntervals;
  const proposal = proposedLoop(intervals, transport.locatedAt, resolved.fps, resolved.frames);
  const scope = beat?.id ?? (dock.groupId ?? dock.selected ?? 'timeline') + '/' + Math.max(0, intervals.findIndex(i => i.end > proposal.from && i.from <= proposal.end));
  const {propose} = transport;
  const {from, end} = proposal;
  useEffect(() => { if (!dock.rulerOnly) propose(scope, {from, end}); }, [scope, from, end, propose, dock.rulerOnly]);
  const [rulerView, holdView] = useState<ReviewTimelineView | null>(null);
  const neighbors = beat && resolved.beats?.filter(b => b.scene === beat.scene);
  const focus = neighbors?.length ? {from:Math.min(...neighbors.map(b => b.from)), end:Math.max(...neighbors.map(b => b.end))-1} : proposal;
  const {view: liveView, attachAxis, attachSurface, zoom, fit, pan} = useTuningTimelineView(frames, beat?.scene ?? scope, focus, transport.region, dock.frame, transport.playing && !transport.looping && !rulerView, proposal);
  const gesture = useTuningLaneGesture(dock, liveView);
  const view = rulerView ?? gesture.frozenView ?? liveView;
  const visible = reviewTimelineVisibleFrames(view), last = view.start + visible;
  const tracks = useMemo(() => visibleTuningTracks(resolved.tracks, dock.contextLanes, view.start, last),
    [resolved.tracks, dock.contextLanes, view.start, last]);
  const [allTracks, showTracks] = useState(false);
  const activeCurve = knob?.editor.view === 'property' ? knob : knobs.find(k => k.id === beat?.curve);
  const showFocusedTrack = beat && !allTracks && knob && ['events','strip'].includes(knob.editor.view);
  const [height, setHeight] = useState(276);
  useStudioHotkeys(dock.shortcutsEnabled ? [
    {hotkey: '=', callback: () => zoom(2), options: {meta: {group: 'timeline', name: 'Zoom in'}}},
    {hotkey: {key: '=', shift: true}, callback: () => zoom(2), options: {meta: {group: 'timeline', name: 'Zoom in'}}},
    {hotkey: '-', callback: () => zoom(.5), options: {meta: {group: 'timeline', name: 'Zoom out'}}},
    {hotkey: '0', callback: () => fit('whole'), options: {meta: {group: 'timeline', name: 'Fit video'}}},
    {hotkey: 'Shift+Z', callback: () => fit('whole'), options: {meta: {group: 'timeline', name: 'Fit video'}}},
    {hotkey: 'F', callback: () => fit('loop'), options: {meta: {group: 'timeline', name: 'Fit loop'}}},
  ] : []);
  const x = (frame: number) => reviewTimelineXOf(view, frame);
  return <Box component="section" ref={attachSurface} aria-label="Timeline" {...stylex.props(s.group, s.sized(dock.rulerOnly ? 132 : height))}>
    {!dock.rulerOnly && <TuningPanelDivider axis="height" value={height} min={132} max={Math.max(160, (typeof window === 'undefined' ? 800 : window.innerHeight) * .43)} onChange={setHeight} label="Timeline height"/>}
    <Box {...stylex.props(s.heading)}>
      <Box fz="sm" {...stylex.props(s.title)}>Timeline</Box>
      {(['from','end'] as const).map(markEdge => {
        const word = markEdge === 'from' ? 'in' : 'out';
        const limit = markEdge === 'from' ? 0 : frames - 1;
        return <Menu key={markEdge} position="top-start" withinPortal>
          <Menu.Target><UnstyledButton aria-label={`Loop ${word} at ${tuningTime(transport.region[markEdge], resolved.fps)}, options`} {...stylex.props(s.tool)}>
            {markEdge === 'from' ? 'In' : 'Out'} {tuningTime(transport.region[markEdge], resolved.fps)} <ChevronDown size={12}/>
          </UnstyledButton></Menu.Target>
          <Menu.Dropdown>
            <Menu.Item onClick={() => transport.setRegion(markedLoop(transport.region, markEdge, dock.frame))}>Set {word} at playhead</Menu.Item>
            <Menu.Item onClick={() => dock.onSeek(transport.region[markEdge])}>Go to {word} point</Menu.Item>
            <Menu.Item disabled={transport.region[markEdge] === limit} onClick={() => transport.setRegion(markedLoop(transport.region, markEdge, limit))}>Clear {word} point</Menu.Item>
          </Menu.Dropdown>
        </Menu>;
      })}
      {beat && <UnstyledButton aria-expanded={allTracks} onClick={() => showTracks(!allTracks)}
        {...stylex.props(s.tool, allTracks && s.toggled)}>{allTracks ? 'Fewer tracks' : 'More tracks'}</UnstyledButton>}
      <Box {...stylex.props(s.spacer)}/>
      <UnstyledButton aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoom(.5)} {...stylex.props(s.tool)}><Minus size={15}/></UnstyledButton>
      <UnstyledButton aria-label="Zoom in" title="Zoom in (=)" onClick={() => zoom(2)} {...stylex.props(s.tool)}><Plus size={15}/></UnstyledButton>
      <UnstyledButton title="Zoom to loop (F)" onClick={() => fit('loop')} {...stylex.props(s.tool)}>Fit loop</UnstyledButton>
      {knob && <UnstyledButton onClick={() => fit('selection')} {...stylex.props(s.tool)}>Fit selection</UnstyledButton>}
      <UnstyledButton title="Fit video (Shift+Z or 0)" onClick={() => fit('whole')} {...stylex.props(s.tool)}>Fit video</UnstyledButton>
    </Box>
    <Box {...stylex.props(s.fixedRuler)}>
      <TuningLoopRuler view={view} fps={resolved.fps} transport={transport} attach={attachAxis} holdView={holdView} dragging={!!rulerView} motion={dock.motionEnabled}/>
    </Box>
    <Box {...stylex.props(s.timelineRows)}>
      {beat && <TuningBeatLanes dock={dock} view={view}/>}
      {showFocusedTrack && <TuningPropertyRow key={knob.id} knob={knob} dock={dock} view={view}/>}
      {!dock.rulerOnly && (!beat || allTracks) && <TuningPartLanes dock={dock} view={view}/>}
      {!dock.rulerOnly && (!beat || allTracks) && tracks.map(row => <Box key={`${row.project ? 'project' : 'context'}/${row.label}`} {...stylex.props(s.row)}>
        <Box fz="sm" {...stylex.props(s.count)}>{row.label}</Box>
        <Box {...stylex.props(s.track)} onClick={e => dock.onSeek(reviewTimelineFrameAt(view, e.clientX - e.currentTarget.getBoundingClientRect().left))}>
          {row.intervals.map(i => {
            const left = Math.max(0, x(i.from)), width = Math.max(1, Math.min(view.width, x(i.end)) - left);
            const playInterval = () => transport.playLoop({ from: i.from, end: i.end - 1 });
            return <UnstyledButton key={i.from + '/' + i.end + '/' + i.label} aria-label={`${row.label}, ${i.label} at ${tuningTime(i.from, resolved.fps)}`}
              title={`${i.label} · ${tuningTime(i.from, resolved.fps)} · Double-click to loop`}
              onClick={e => {
                if (e.detail === 0) { e.stopPropagation(); if (dock.motionEnabled) playInterval(); }
              }}
              onDoubleClick={e => {e.stopPropagation(); if (dock.motionEnabled) playInterval();}}
              fz="xs" {...stylex.props(s.landmark, row.project && s.projectInterval, s.span(`${left}px`, `${width}px`))}>{width >= 20 ? i.label : ''}</UnstyledButton>;
          })}
          <Box {...stylex.props(s.playhead, s.at(`${x(dock.frame)}px`))}/>
        </Box>
      </Box>)}
      {knob && lane && !['property','events','strip'].includes(knob.editor.view) && <TuningSelectedLane dock={dock} knob={knob} lane={lane} view={view} gesture={gesture} snap={magnet}/>}
      {knob && lane && knob.editor.view === 'curve' && <TuningLaneCurve dock={dock} knob={knob} lane={lane} gesture={gesture}/>}
    </Box>
    {beat && !allTracks && activeCurve && <Box {...stylex.props(s.fixedRuler)}>
      <TuningPropertyRow key={activeCurve.id} knob={activeCurve} dock={dock} view={view}/>
    </Box>}
    {view.zoom > 1 && <TuningTimelineOverview view={view} fps={resolved.fps} pan={pan}/>}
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
