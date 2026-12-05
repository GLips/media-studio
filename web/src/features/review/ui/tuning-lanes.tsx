import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { Play } from 'lucide-react';
import { useMemo, useState } from 'react';
import { tuningJoin, tuningLaneAt, tuningNudge, type TuningLanesProps } from './tuning-lane-clock.ts';
import { TuningSelectedLane } from './tuning-selected-lane.tsx';
import { TuningLaneCurve } from './tuning-lane-curve.tsx';
import { laneStyles as s } from './tuning-lane-styles.ts';
import { tuningTime } from './tuning-time.ts';
import { useTuningLaneGesture } from './use-tuning-lane-gesture.ts';

export type { TuningAudition, TuningLanesProps } from './tuning-lane-clock.ts';

export function TuningLanes(dock: TuningLanesProps) {
  const { resolved, knobs } = dock;
  const knob = knobs.find(k => k.id === dock.selected);
  const lane = knob && tuningLaneAt(knob, resolved);
  const edge = lane?.grip;
  const resolve = dock.resolve;
  const steps = useMemo(() => !knob || !edge ? [] : [-1, 1].map(direction => ({
    word: direction < 0 ? 'earlier' : 'later',
    sample: tuningNudge(resolved, resolve, knob.id, edge.frame, direction),
  })), [knob, edge, resolved, resolve]);
  const [snap, setSnap] = useState('none');
  const references = [...new Set(resolved.magnets.map(m => m.kind))];
  const magnet = references.find(kind => kind === snap) ?? false;
  const gesture = useTuningLaneGesture(dock);
  return <Box component="section" aria-label="Timeline" {...stylex.props(s.group)}>
    {dock.contextLanes?.map(row => <Box key={row.label} {...stylex.props(s.row)}>
      <Box fz="xs" {...stylex.props(s.count)}>{row.label}</Box>
      <Box {...stylex.props(s.track)}>{row.bands}
        <Box {...stylex.props(s.playhead, s.at(`${100 * dock.frame / resolved.frames}%`))} />
      </Box>
    </Box>)}
    {dock.indexOpen && knob && lane && <>
      <TuningSelectedLane key={knob.id} dock={dock} knob={knob} lane={lane} gesture={gesture} snap={magnet}/>
      {edge && <Box {...stylex.props(s.field)}>
        {steps.map(({ word, sample: step }) => {
          const delta = Math.abs(step.frame - edge.frame);
          return <UnstyledButton key={word} disabled={dock.disabled || !delta} {...stylex.props(s.tool)}
            onClick={() => {
              dock.onBegin(knob.id);
              dock.onPreview(step.values, step.frame);
              dock.onLand(step.values, knob.id);
            }}>{delta ? tuningTime(delta, resolved.fps) : 'No'} {word}</UnstyledButton>;
        })}
        <UnstyledButton disabled={!dock.motionEnabled} onClick={() => dock.onReplay(tuningJoin(resolved, lane, dock.frame, false))}
          {...stylex.props(s.tool)}><Play size={12}/>Preview this moment</UnstyledButton>
        {references.length > 0 && <Box component="select" aria-label="Snap timing to" value={magnet || 'none'}
          onChange={e => setSnap(e.currentTarget.value)} {...stylex.props(s.gain)}>
          <option value="none">Drag freely</option>
          {references.map(kind => <option key={kind} value={kind}>Snap to {kind}s</option>)}
        </Box>}
        {dock.stride}
      </Box>}
      {knob.editor.view === 'curve' && <TuningLaneCurve dock={dock} knob={knob} lane={lane} gesture={gesture}/>}
    </>}
  </Box>;
}
