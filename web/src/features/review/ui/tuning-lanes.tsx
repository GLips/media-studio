import { Box, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { ChevronDown, ChevronRight, Clock3, Component, Magnet, Play, Repeat2, SlidersHorizontal, Spline } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { TuningKnob, TuningResolvedLane } from '#lib/platform/tuning/models/tuning.ts';
import { colors } from '#web/shared/ui/theme.stylex.ts';
import { tuningBeatLength, tuningJoin, tuningLaneAt, tuningNudge, type TuningLanesProps } from './tuning-lane-clock.ts';
import { TuningLaneCurve } from './tuning-lane-curve.tsx';
import { TuningLaneEdge, type TuningDragGain } from './tuning-lane-edge.tsx';
import { laneStyles as s } from './tuning-lane-styles.ts';
import { useTuningLaneGesture } from './use-tuning-lane-gesture.ts';

export type { TuningAudition, TuningLanesProps } from './tuning-lane-clock.ts';

const percent = (frame: number, frames: number) => `${100 * frame / frames}%`;
const includesFrame = (lane: TuningResolvedLane, frame: number) => lane.intervals.some(i => i.from <= frame && frame < i.end);
const laneIcons = { timing: Clock3, curve: Spline, number: SlidersHorizontal, choice: Component, custom: Component };

const trace = (l: TuningResolvedLane) => l.curve?.map(p => `${p.frame},${17 - p.value * 14}`).join(' ');

function ClockCurve({ lane, baseline, frames, start, selected, frame }: { lane: TuningResolvedLane; baseline: TuningResolvedLane; frames: number; start: number; selected: boolean; frame: number }) {
  const dot = lane.curve?.find(sample => sample.frame === frame);
  return <Fragment>
    <svg aria-hidden="true" viewBox={`${start} 0 ${frames} 20`} preserveAspectRatio="none" {...stylex.props(s.curve)}>
      <polyline points={trace(baseline)} fill="none" stroke={colors.dim} strokeDasharray="1 3" vectorEffect="non-scaling-stroke" />
      <polyline points={trace(lane)} fill="none" stroke={selected ? colors.cream : colors.mark} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
    </svg>
    {dot && frame >= start && frame < start+frames && <Box aria-hidden {...stylex.props(s.dot, s.place(percent(frame-start, frames), `${85 - dot.value * 70}%`))} />}
  </Fragment>;
}

function LaneField({ dock, knob, lane, replay, loop }: { dock: TuningLanesProps; knob: TuningKnob; lane: TuningResolvedLane; replay: boolean; loop: boolean }) {
  const edge = lane.grip, beat = edge && tuningBeatLength(dock.resolved, edge.frame);
  const next = lane.intervals.find(i => i.from > dock.frame) ?? lane.intervals[0];
  const nudge = (step: number) => {
    if (!edge) return;
    const sample = tuningNudge(dock.resolved, dock.resolve, knob.id, edge.frame, step);
    if (sample.frame === edge.frame) return;
    const clock = dock.resolve(sample.values);
    dock.onBegin();
    dock.onPreview(sample.values, sample.frame);
    dock.onLand(sample.values, knob.id, replay ? tuningJoin(clock, tuningLaneAt(knob, clock), sample.frame, loop) : undefined);
  };
  return <Box {...stylex.props(s.field)}>
    {edge && <>
      <Text component="span" fz="xs" {...stylex.props(s.mono)}>f{edge.frame} · {(edge.frame / dock.resolved.fps).toFixed(2)}s</Text>
      <Box {...stylex.props(s.cluster)}>{[-1, 1, -(beat ?? 10), beat ?? 10].map((step, index) =>
        <UnstyledButton fz="sm" key={`${index < 2 ? 'frame' : 'beat'}${step}`} disabled={dock.disabled} onClick={() => nudge(step)}
          aria-label={`Nudge ${knob.label} ${step < 0 ? 'earlier' : 'later'} by ${index > 1 && beat ? 'one beat' : Math.abs(step) + ' frame'}`}
          {...stylex.props(s.tool)}>{step < 0 ? '−' : '+'}{index > 1 && beat ? '1 beat' : `${Math.abs(step)}f`}</UnstyledButton>)}</Box>
    </>}
    {!edge && next && !includesFrame(lane, dock.frame) && <UnstyledButton fz="sm" onClick={() => dock.onSeek(next.from)} {...stylex.props(s.tool)}>
      Go to next appearance <ChevronRight size={12} />
    </UnstyledButton>}
    {!edge && (includesFrame(lane, dock.frame) || !next) && <Text component="span" fz="xs" {...stylex.props(s.mono)}>
      {knob.editor.view === 'curve' ? 'Progress over time' : knob.label}{lane.intervals.length > 0 && ` · ${lane.intervals.map(i => `f${i.from}–${i.end - 1}`).join(', ')}`}
    </Text>}
  </Box>;
}

/** A full-piece clock. Each knob occupies one row even when the author places it on several targets or intervals. */
export function TuningLanes(dock: TuningLanesProps) {
  const { resolved, knobs, selected } = dock;
  const selectionKey = JSON.stringify([selected, dock.target, dock.openRequest]);
  const [foldedAt, setFoldedAt] = useState<string | null>(selected || dock.openRequest ? null : selectionKey);
  const open = foldedAt !== selectionKey;
  const [here, setHere] = useState(false);
  const [step, setStep] = useState<TuningDragGain>('Normal'), [snap, setSnap] = useState(true);
  const [replay, setReplay] = useState(true), [loop, setLoop] = useState(false);
  const gesture = useTuningLaneGesture(dock, replay, loop);
  const selectedRow = useRef<HTMLDivElement>(null);
  const rowsBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = selectedRow.current, box = rowsBox.current;
    if (!row || !box || !open || !selected) return;
    const rowRect = row.getBoundingClientRect(), boxRect = box.getBoundingClientRect();
    if (rowRect.top < boxRect.top) box.scrollTop += rowRect.top - boxRect.top;
    if (rowRect.bottom > boxRect.bottom) box.scrollTop += rowRect.bottom - boxRect.bottom;
  }, [selected, open]);
  const whole = gesture.frozenFrames ?? resolved.frames;
  const [window, setWindow] = useState({ zoom: 1, start: 0 });
  const zoom = open ? window.zoom : 1, frames = whole / zoom;
  const start = Math.min(Math.max(0, whole - frames), window.start);
  const visible = (f: number) => f >= start && f < start + frames;
  const at = (f: number) => percent(f - start, frames);
  const band = (from: number, end: number) => {
    const left = Math.max(start, from), right = Math.min(start+frames, end);
    return s.span(at(left), percent(Math.max(0, right-left), frames));
  };
  const chosen = knobs.find(k => k.id === selected);
  const chosenLane = chosen && tuningLaneAt(chosen, resolved);
  const audition = chosenLane && (chosenLane.grip || chosenLane.curve) ? tuningJoin(resolved, chosenLane, dock.frame, loop) : undefined;
  const occupied = new Map(resolved.lanes.flatMap(l => l.intervals.map(i => [`${i.from}–${i.end}`, i] as const)));
  const stableTicks = resolved.magnets.filter(t => t.kind === 'beat' && visible(t.frame));
  const tickStep = Math.max(1, Math.ceil(frames / 8 / resolved.fps)) * resolved.fps;
  const ruler = Array.from({ length: Math.ceil(frames / tickStep) + 1 }, (_, i) => tickStep * (i + Math.ceil(start / tickStep))).filter(visible);
  return <Box component="section" fz="sm" aria-label="Tuning controls" {...stylex.props(s.group)}>
    {dock.contextLanes?.map(lane => <Box key={lane.label} {...stylex.props(s.row)}><Box fz="xs" {...stylex.props(s.count)}>{lane.label}</Box><Box {...stylex.props(s.clip)}><Box {...stylex.props(s.context(`${zoom * 100}%`, percent(-start, whole)))}>{lane.bands}</Box></Box></Box>)}
    <Box {...stylex.props(s.heading)}>
      <UnstyledButton fz="sm" aria-expanded={open} onClick={() => setFoldedAt(open ? selectionKey : null)} {...stylex.props(s.title)}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Controls <Box component="span" {...stylex.props(s.count)}>{knobs.length}</Box>
      </UnstyledButton>
      {!open && <Box aria-hidden {...stylex.props(s.summary)}>{Array.from(occupied, ([key, i]) =>
        <Box key={key} {...stylex.props(s.occupancy, s.span(percent(i.from, whole), percent(i.end - i.from, whole)))} />)}</Box>}
      {open && <Box {...stylex.props(s.cluster)}>{['All', 'Here'].map(scope => <UnstyledButton fz="sm" key={scope} aria-pressed={(scope === 'Here') === here}
        onClick={() => setHere(scope === 'Here')} {...stylex.props(s.tool, (scope === 'Here') === here && s.toggled)}>{scope}</UnstyledButton>)}</Box>}
      {open && <Box {...stylex.props(s.spacer)} />}
      {open && chosenLane && (chosenLane.grip || chosenLane.curve) && <Box {...stylex.props(s.cluster)}>
        <UnstyledButton fz="sm" disabled={dock.motionEnabled === false} onClick={() => dock.onReplay(tuningJoin(resolved, chosenLane, dock.frame, loop))} {...stylex.props(s.tool)}>
          <Play size={12} /> Replay join</UnstyledButton>
        <UnstyledButton fz="sm" disabled={dock.motionEnabled === false} aria-pressed={replay} onClick={() => setReplay(!replay)} {...stylex.props(s.tool)}>
          <Box component="span" aria-hidden {...stylex.props(s.switchTrack, replay && s.switchOn)} />
          Replay on release</UnstyledButton>
        <UnstyledButton fz="sm" disabled={dock.motionEnabled === false} aria-pressed={loop} onClick={() => {setLoop(!loop);dock.onLoopChange?.(!loop);}} {...stylex.props(s.tool, loop && s.toggled)}>
          <Repeat2 size={12} /> Loop join</UnstyledButton>
      </Box>}

      {open && <Box {...stylex.props(s.cluster)}>
        <UnstyledButton fz="sm" aria-pressed={snap} onClick={() => setSnap(!snap)} {...stylex.props(s.tool, snap && s.toggled)}><Magnet size={12} /> Snap</UnstyledButton>
        <Box component="label" {...stylex.props(s.muted)}>Gain <Box component="select" aria-label="Drag gain" value={step}
          onChange={e => { const v = e.currentTarget.value; if (v === 'Fine' || v === 'Normal' || v === 'Coarse') setStep(v); }}
          {...stylex.props(s.gain)}>{['Fine', 'Normal', 'Coarse'].map(g => <option key={g}>{g}</option>)}</Box></Box>
      </Box>}
    </Box>
    {open && <>
      <Box ref={rowsBox} {...stylex.props(s.rows)}>
        <Box {...stylex.props(s.row)}><Box {...stylex.props(s.cluster)}><Box fz="xs" {...stylex.props(s.count)}>Time</Box>
          <Box component="select" aria-label="Timeline zoom" disabled={!!gesture.activeId} value={zoom} onChange={e => {
            const next = Number(e.currentTarget.value), pivot = chosenLane?.grip?.frame ?? dock.frame;
            setWindow({zoom: next, start: Math.max(0, Math.min(whole-whole/next, pivot-whole/(2*next)))});
          }} {...stylex.props(s.gain)}>{[1,2,4].map(n => <option key={n} value={n}>{n === 1 ? 'Fit' : `${n}×`}</option>)}</Box></Box>
          <Box {...stylex.props(s.ruler)}>{ruler.map(frame => <Box key={frame} fz="xs" {...stylex.props(s.rulerTick, s.at(at(frame)))}>{Number((frame / resolved.fps).toFixed(2))}s</Box>)}</Box></Box>
        {zoom > 1 && <Box {...stylex.props(s.row)}><Box fz="xs" {...stylex.props(s.count)}>Visible · f{Math.floor(start)}–{Math.ceil(start+frames)-1}</Box>
          <Box component="input" type="range" aria-label="Pan timeline" min={0} max={whole-frames} step={1} value={start} disabled={!!gesture.activeId}
            onChange={e => setWindow({zoom, start: Number(e.currentTarget.value)})} {...stylex.props(s.pan)}/></Box>}
        {knobs.map((knob, index) => {
          const lane = tuningLaneAt(knob, resolved), baseline = tuningLaneAt(knob, dock.baseline);
          const active = knob.id === selected;
          if (here && !active && !includesFrame(lane, dock.frame)) return null;
          const Icon = laneIcons[knob.editor.view];
          const choose = () => dock.onSelect(knob.id);
          return <Fragment key={knob.id}>
            <Box ref={active ? selectedRow : undefined} {...stylex.props(s.row)}>
              <UnstyledButton fz="sm" onClick={choose} aria-pressed={active} {...stylex.props(s.name, active && s.selected)}>
                <Icon size={13} /><Box component="span" {...stylex.props(s.nameText)}>{knob.label}</Box>
              </UnstyledButton>
              <Box {...stylex.props(s.track, index % 2 === 1 && s.alt)}>
                {active && audition && <Box title="Join audition" {...stylex.props(s.audition, band(audition.from, audition.end+1))} />}
                {stableTicks.map(t => <Box key={t.label + t.frame} {...stylex.props(s.tick, s.at(at(t.frame)))} />)}
                {lane.intervals.filter(i => i.end > start && i.from < start+frames).map(i => <UnstyledButton fz="sm" key={`${i.from}-${i.end}`} aria-label={`${knob.label}, frames ${i.from} to ${i.end - 1}`}
                  onClick={() => { choose(); if (lane.grip && dock.motionEnabled !== false) dock.onReplay(tuningJoin(resolved, lane, i.from, loop)); }}
                  {...stylex.props(s.band, !!lane.grip && s.bracket, band(i.from, i.end))} />)}
                {lane.curve && <ClockCurve start={start} lane={lane} baseline={baseline} frames={frames} selected={active} frame={dock.frame} />}
                {!lane.intervals.length && !lane.grip && <Box {...stylex.props(s.unplaced)}>Location unspecified</Box>}
                {visible(dock.frame) && <Box {...stylex.props(s.playhead, s.at(at(dock.frame)))} />}
                {baseline.grip && visible(baseline.grip.frame) && <Box {...stylex.props(s.ghost, s.at(at(baseline.grip.frame)))} />}
                {lane.grip && (visible(lane.grip.frame) || gesture.activeId === knob.id) && <TuningLaneEdge start={start} dock={dock} knob={knob} frames={frames} lane={lane} gesture={gesture} step={step} snap={snap} />}
              </Box>
            </Box>
            {active && knob.editor.view === 'curve' && <TuningLaneCurve dock={dock} knob={knob} lane={lane} gesture={gesture} replay={replay} loop={loop} />}
          </Fragment>;
        })}
      </Box>
      {chosen && chosenLane && <LaneField dock={dock} knob={chosen} lane={chosenLane} replay={replay} loop={loop} />}
    </>}
  </Box>;
}
