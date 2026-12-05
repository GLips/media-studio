import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { Magnet, Play } from 'lucide-react';
import { useState } from 'react';
import { tuningJoin, tuningLaneAt, tuningTargetEdges, type TuningLanesProps } from './tuning-lane-clock.ts';
import { TuningSelectedLane } from './tuning-selected-lane.tsx';
import { TuningTap } from './tuning-tap.tsx';
import { TuningLaneCurve } from './tuning-lane-curve.tsx';
import { TuningLaneEdge } from './tuning-lane-edge.tsx';
import { laneStyles as s } from './tuning-lane-styles.ts';
import { useTuningLaneGesture } from './use-tuning-lane-gesture.ts';

export type { TuningAudition, TuningLanesProps } from './tuning-lane-clock.ts';

const percent = (frame: number, frames: number) => `${100 * frame / frames}%`;
/** Keep the context clock and its gutter in place as the selected subject changes. */
export function TuningLanes(dock: TuningLanesProps) {
  const { resolved, selected, knobs } = dock;
  const [snap, setSnap] = useState(true);
  const [requestedKind, setKind] = useState<'beat' | 'word' | 'cue'>('beat');
  const kinds = [...new Set(resolved.magnets.map(m => m.kind))];
  const kind = kinds.includes(requestedKind) ? requestedKind : kinds[0];
  const magnet = snap && kind;
  const [curve, editCurve] = useState<string>();
  const [tapId, setTapId] = useState<string>();
  const [replay, setReplay] = useState(true);
  const [loop, setLoop] = useState(false);
  const gesture = useTuningLaneGesture(dock, replay, loop);
  const frames = gesture.frozenFrames ?? resolved.frames;
  const selectedKnob = knobs.find(k => k.id === selected);
  const selectedLane = resolved.lanes.find(l => l.id === selected);
  const located = knobs.filter(k => dock.target && k.placements.some(p => p.target === dock.target));
  const relatedEdges = tuningTargetEdges(resolved, located);
  const edgeLane = selectedLane?.grip ? selectedLane : relatedEdges[0];
  const timing = knobs.find(k => k.id === edgeLane?.id);
  const shape = selectedKnob?.editor.view === 'curve' ? selectedKnob : located.find(k => k.editor.view === 'curve');
  const rows = dock.contextLanes?.length ? dock.contextLanes : [{label: 'Time', bands: null}];
  const edge = edgeLane?.grip;
  const canTap = !!dock.mediaFrame && dock.motionEnabled && !dock.disabled;
  const stride = timing?.id === selected && dock.stride;
  const curveKnobs = located.filter(k => tuningLaneAt(k, resolved).curve);
  const presets = dock.presets?.filter(take => curveKnobs.some(k => JSON.stringify(take.values[k.id]) !== JSON.stringify(k.initial)));
  return <Box component="section" aria-label="Tuning controls" {...stylex.props(s.group)}>
    {rows.map((row, i) => <Box key={row.label} {...stylex.props(s.row)}>
      <Box fz="xs" {...stylex.props(s.count)}>{row.label}</Box>
      <Box {...stylex.props(s.track)}>
        {row.bands}
        {i === 1 && stride && edge && <Box {...stylex.props(s.strideAt, s.at(`clamp(0px, ${percent(edge.frame, frames)}, calc(100% - 220px))`))}>{stride}</Box>}
        <Box {...stylex.props(s.playhead, s.at(percent(dock.frame, frames)))} />
        {i === 0 && edge && edgeLane && timing && !(dock.indexOpen && selected === timing.id) && <>
          <Box {...stylex.props(s.ghost, s.at(percent(dock.previousEdge ?? dock.baseline.lanes.find(l => l.id === timing.id)?.grip?.frame ?? edge.frame, frames)))} />
          <TuningLaneEdge start={0} dock={dock} knob={timing} lane={edgeLane} frames={frames} step="Normal" snap={magnet} gesture={gesture} />
        </>}
      </Box>
    </Box>)}
    <Box {...stylex.props(s.heading)}>
      <UnstyledButton fz="sm" aria-expanded={!!dock.indexOpen} onClick={dock.onIndex} {...stylex.props(s.tool)}>Controls · {knobs.length}</UnstyledButton>
      {relatedEdges.length > 1 && <Box component="select" aria-label="Event to place" value={timing?.id} onChange={e => dock.onSelect(e.currentTarget.value)} {...stylex.props(s.gain)}>
        {relatedEdges.map(l => <option key={l.id} value={l.id}>{knobs.find(k => k.id === l.id)?.label}</option>)}
      </Box>}
      {timing && edgeLane && <>
        <UnstyledButton disabled={!canTap} onClick={() => {
          dock.onSelect(timing.id); dock.onBegin(timing.id); setTapId(timing.id); dock.onTapMode?.(true);
          dock.onReplay(tuningJoin(resolved, edgeLane, dock.frame, true));
        }} {...stylex.props(s.tool)}>Tap when it should land</UnstyledButton>
        <UnstyledButton disabled={!dock.motionEnabled} onClick={() => dock.onReplay(tuningJoin(resolved, edgeLane, dock.frame, loop))} {...stylex.props(s.tool)}><Play size={12}/>Replay join</UnstyledButton>

      </>}
      {shape && presets?.map(take =>
        <UnstyledButton key={take.key} disabled={dock.disabled} {...stylex.props(s.tool)} onClick={() => {
          const next = {...dock.values};
          for (const k of curveKnobs) next[k.id] = take.values[k.id];
          const clock = dock.resolve(next);
          dock.onBegin(shape.id); dock.onSelect(shape.id); dock.onLand(next, shape.id, tuningJoin(clock, tuningLaneAt(shape, clock), dock.frame, true));
        }}>{take.label}</UnstyledButton>)}
      {shape && <UnstyledButton disabled={dock.disabled} {...stylex.props(s.tool)} onClick={() => {
        dock.onSelect(shape.id); editCurve(curve === shape.id ? undefined : shape.id);
      }}>{curve === shape.id && selected === shape.id ? 'Close curve' : 'Edit curve'}</UnstyledButton>}
      {rows.length === 1 && stride}
      <Box {...stylex.props(s.spacer)} />
      {timing && dock.indexOpen && kinds.length > 1 && <Box component="select" aria-label="Snap reference" value={kind}
        onChange={e => { const next = kinds.find(k => k === e.currentTarget.value); if (next) setKind(next); }} {...stylex.props(s.gain)}>
        {kinds.map(k => <option key={k} value={k}>{k}s</option>)}
      </Box>}
      {timing && kind && <UnstyledButton aria-pressed={snap} {...stylex.props(s.tool, snap && s.toggled)} onClick={() => setSnap(!snap)}><Magnet size={12}/>Snap to {kind}s</UnstyledButton>}
    </Box>
    {dock.indexOpen && selectedKnob && selectedLane && <>
      <TuningSelectedLane key={selectedKnob.id} dock={dock} knob={selectedKnob} lane={selectedLane} gesture={gesture} snap={magnet}/>
      {selectedLane.grip && <Box {...stylex.props(s.field)}>
        <UnstyledButton disabled={!dock.motionEnabled} aria-pressed={replay} onClick={() => setReplay(!replay)} {...stylex.props(s.tool, replay && s.toggled)}>Replay on release</UnstyledButton>
        <UnstyledButton disabled={!dock.motionEnabled} aria-pressed={loop} onClick={() => { setLoop(!loop); dock.onLoopChange?.(!loop); }} {...stylex.props(s.tool, loop && s.toggled)}>Loop join</UnstyledButton>
      </Box>}
    </>}
    {shape && curve === shape.id && selected === shape.id && <TuningLaneCurve dock={dock} knob={shape} lane={tuningLaneAt(shape,resolved)} gesture={gesture} replay loop={false}/>}
    {tapId && <TuningTap dock={dock} id={tapId} close={() => { setTapId(undefined); dock.onTapMode?.(false); }} />}
  </Box>;
}
