import { tuningTime } from './tuning-time.ts';
import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import type { TuningKnob, TuningResolvedLane } from '#lib/platform/tuning/models/tuning.ts';
import { tuningBeatLength, tuningHoldDelta, tuningMagnetAt, tuningNudge, tuningReferenceTicks, type TuningClock, type TuningLanesProps } from './tuning-lane-clock.ts';
import { laneStyles as s } from './tuning-lane-styles.ts';
import type { TuningLaneGesture } from './use-tuning-lane-gesture.ts';

export type TuningDragGain = 'Fine' | 'Normal' | 'Coarse';
const gains = { Fine: 0.25, Normal: 1, Coarse: 4 };

type EdgeProps = {
  dock: TuningLanesProps; lane: TuningResolvedLane; knob: TuningKnob; step: TuningDragGain; snap: TuningClock['magnets'][number]['kind'] | false;
  gesture: TuningLaneGesture; frames: number; start: number;
};

type EdgeDrag = {
  pointer: number; origin: number; raw: number; x: number; px: number; clock: TuningClock;
  beats?: number; ticks: TuningClock['magnets']; magnet?: TuningClock['magnets'][number];
};

export function TuningLaneEdge({ dock, lane, knob, step, snap, gesture, frames, start }: EdgeProps) {
  const drag = useRef<EdgeDrag | null>(null);
  const keyRun = useRef<{ clock: TuningClock; start: number; frame: number } | null>(null);
  const grip = lane.grip;
  if (!grip) return null;
  const offset = dock.previousEdge === undefined ? 0 : grip.frame - dock.previousEdge;
  const description = offset && `${tuningTime(Math.abs(offset), dock.resolved.fps)} ${offset < 0 ? 'earlier' : 'later'} · ${grip.edge.changesSceneEnd ? 'following scenes shift' : 'scene end fixed'}`;
  const pointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || dock.disabled || gesture.active.current) return;
    e.stopPropagation();
    const width = e.currentTarget.parentElement?.getBoundingClientRect().width ?? 0;
    if (!width) return;
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.begin(knob.id, e.currentTarget);
    drag.current = { pointer: e.pointerId, origin: grip.frame, raw: grip.frame, x: e.clientX, px: width / frames,
      beats: tuningBeatLength(dock.resolved, grip.frame), clock: dock.resolved,
      ticks: tuningReferenceTicks(dock.resolved, dock.resolve, knob.id, grip.frame).filter(t => t.kind === snap) };
    gesture.preview(() => ({ values: dock.values, frame: grip.frame, label: tuningHoldDelta(grip.frame, grip.frame, lane, dock.resolved.fps, drag.current?.beats) }));
  };
  const pointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const motion = drag.current;
    if (!motion || motion.pointer !== e.pointerId || !gesture.active.current) return;
    const shiftGain = e.altKey ? gains.Coarse : gains.Fine;
    const gain = e.shiftKey ? shiftGain : gains[step];
    motion.raw += (e.clientX - motion.x) * gain / motion.px;
    motion.x = e.clientX;
    motion.magnet = snap && !e.altKey ? tuningMagnetAt(motion.raw, motion.px, motion.ticks, motion.magnet) : undefined;
    const desired = motion.magnet?.frame ?? Math.round(motion.raw), magnet = motion.magnet?.label;
    gesture.preview(() => {
      const values = motion.clock.moveEdge(knob.id, desired);
      const frame = dock.resolve(values).lanes.find(l => l.id === knob.id)?.grip?.frame ?? grip.frame;
      const bound = new Map([[knob.editor.min, 'Minimum'], [knob.editor.max, 'Maximum']]).get(Number(values[knob.id]));
      const delta = tuningHoldDelta(frame, motion.origin, lane, dock.resolved.fps, motion.beats);
      return { values, frame, label: [delta, bound ?? (frame === desired && magnet)].filter(Boolean).join(' · ') };
    });
  };
  const keyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); e.stopPropagation();
    if (!gesture.active.current) {
      gesture.begin(knob.id, e.currentTarget);
      keyRun.current = { clock: dock.resolved, start: grip.frame, frame: grip.frame };
    }
    const run = keyRun.current;
    if (!run) return;
    const beat = tuningBeatLength(run.clock, run.frame);
    const nudge = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? beat ?? 10 : 1);
    const sample = tuningNudge(run.clock, dock.resolve, knob.id, run.frame, nudge);
    run.frame = sample.frame;
    gesture.preview(() => ({ ...sample, label: tuningHoldDelta(sample.frame, run.start, lane, dock.resolved.fps, beat) }));
  };
  const finishKeys = () => {
    if (!keyRun.current) return;
    keyRun.current = null;
    gesture.finish();
  };
  const release = (e: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointer !== e.pointerId) return;
    pointerMove(e);
    drag.current = null;
    gesture.finish();
  };
  return <UnstyledButton disabled={dock.disabled} aria-label={`Drag ${knob.label}`} title={`${knob.label} · ${tuningTime(grip.frame, dock.resolved.fps)}`}
    role="slider" aria-valuenow={grip.frame} aria-valuetext={tuningTime(grip.frame, dock.resolved.fps)}
    onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={release} onLostPointerCapture={() => {
      if (drag.current) { drag.current = null; gesture.cancel(); }
    }} onPointerCancel={gesture.cancel} onKeyDownCapture={keyDown} onKeyUpCapture={e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.stopPropagation(); finishKeys(); }
    }} onBlur={finishKeys}
    {...stylex.props(s.grip, s.at(`${Math.min(100, Math.max(0, (grip.frame-start) / frames * 100))}%`))}>
    <Box component="span" {...stylex.props(s.handle)} />
    <Box component="span" fz="xs" {...stylex.props(s.eventName, grip.frame - start > frames * .7 && s.eventAtEnd)}>{knob.label} · {tuningTime(grip.frame, dock.resolved.fps)}{description ? ` · ${description}` : ''}</Box>
    {gesture.readout && gesture.activeId === knob.id && <Box component="span" fz="xs" {...stylex.props(s.tip)}>{gesture.readout}</Box>}
  </UnstyledButton>;
}
