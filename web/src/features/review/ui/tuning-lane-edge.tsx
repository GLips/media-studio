import { tuningTime } from './tuning-time.ts';
import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import type { TuningKnob } from '#lib/platform/tuning/models/tuning.ts';
import type { PerformanceBeat } from '#lib/platform/tuning/models/tuning-performance.ts';
import { moveTuningGrip, tuningGripFrame, type BeatAddress, tuningBeatLength, tuningMagnetAt, tuningNudge, tuningReferenceTicks, type TuningClock, type TuningLanesProps } from './tuning-lane-clock.ts';
import { laneStyles as s } from './tuning-lane-styles.ts';
import type { TuningLaneGesture } from './use-tuning-lane-gesture.ts';

function edgeTime(label: string, frame: number, origin: number, fps: number, stop?: string) {
  const delta = frame - origin;
  const change = delta ? ` · ${tuningTime(Math.abs(delta), fps)} ${delta < 0 ? 'earlier' : 'later'}` : '';
  return [`${label} · ${tuningTime(frame, fps)}${change}`, stop].filter(Boolean).join(' · ');
}

type BeatLimits = NonNullable<PerformanceBeat['drag']>['limits'];
function stopAt(limits: BeatLimits, frame: number) {
  if (limits?.min && frame <= limits.min.frame) return limits.min.label;
  if (limits?.max && frame >= limits.max.frame) return limits.max.label;
  return undefined;
}

type EdgeProps = {
  dock: TuningLanesProps; frame: number; knob: TuningKnob; snap: TuningClock['magnets'][number]['kind'] | false;
  marker?: BeatMarker; gesture: TuningLaneGesture; window: { frames: number; start: number };
};

type BeatMarker = { address: BeatAddress; label: string; row: number; limits?: BeatLimits };

type EdgeDrag = {
  marker?: BeatAddress; pointer: number; origin: number; raw: number; x: number; px: number; clock: TuningClock;
  min: number; max: number; stops?: BeatLimits; ticks: TuningClock['magnets']; magnet?: TuningClock['magnets'][number];
};

export function TuningLaneEdge({ dock, frame, knob, snap, gesture, window: {frames, start}, marker }: EdgeProps) {
  const drag = useRef<EdgeDrag | null>(null);
  const keyRun = useRef<{ clock: TuningClock; start: number; frame: number; marker?: BeatAddress; stops?: BeatLimits } | null>(null);
  const label = marker?.label ?? knob.label;
  const pointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || dock.disabled || gesture.active.current) return;
    e.stopPropagation();
    const width = e.currentTarget.parentElement?.getBoundingClientRect().width ?? 0;
    if (!width) return;
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.begin(knob.id, e.currentTarget);
    const domain = dock.resolved.lanes.find(l => l.id === knob.id)?.grip?.bounds ?? knob.editor;
    const {min, max} = domain, {step} = knob.editor;
    const last = min !== undefined && max !== undefined && step ? Number((min + Math.floor((max - min) / step + 1e-8) * step).toPrecision(14)) : max;
    const stops = marker?.limits;
    const limits = stops?.min && stops.max ? [] : [min, last].flatMap(value => {
      if (value === undefined || !knob.editor.validate(value)) return [];
      const edge = tuningGripFrame(dock.resolve({ ...dock.values, [knob.id]: value }), knob.id, marker?.address);
      return edge === undefined ? [] : [edge];
    });
    drag.current = { marker: marker?.address, pointer: e.pointerId, origin: frame, raw: frame, x: e.clientX, px: width / frames,
      min: stops?.min?.frame ?? (limits.length ? Math.min(...limits) : 0),
      max: stops?.max?.frame ?? (limits.length ? Math.max(...limits) : dock.resolved.frames - 1), stops, clock: dock.resolved,
      ticks: snap ? tuningReferenceTicks(dock.resolved, dock.resolve, knob.id, frame, marker?.address).filter(t => t.kind === snap) : [] };
    gesture.preview(() => ({ values: dock.values, frame, label: edgeTime(label, frame, frame, dock.resolved.fps) }));
  };
  const pointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const motion = drag.current;
    if (!motion || motion.pointer !== e.pointerId || !gesture.active.current) return;
    const step = (e.clientX - motion.x) * (e.shiftKey ? .25 : 1) / motion.px;
    motion.raw = Math.max(motion.min, Math.min(motion.max, motion.raw + step));
    motion.x = e.clientX;
    motion.magnet = snap && !e.altKey ? tuningMagnetAt(motion.raw, motion.px, motion.ticks, motion.magnet) : undefined;
    const desired = motion.magnet?.frame ?? Math.round(motion.raw), magnet = motion.magnet?.label;
    gesture.preview(() => {
      const values = moveTuningGrip(motion.clock, knob.id, desired, motion.marker);
      const nextFrame = tuningGripFrame(dock.resolve(values), knob.id, motion.marker) ?? motion.origin;
      const bound = new Map([[knob.editor.min, 'Minimum'], [knob.editor.max, 'Maximum']]).get(Number(values[knob.id]));
      const stop = stopAt(motion.stops, desired) ?? bound ?? (nextFrame === desired ? magnet : undefined);
      return { values, frame: nextFrame, label: edgeTime(label, nextFrame, motion.origin, dock.resolved.fps, stop) };
    });
  };
  const keyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); e.stopPropagation();
    if (!gesture.active.current) {
      gesture.begin(knob.id, e.currentTarget);
      keyRun.current = { clock: dock.resolved, start: frame, frame, marker: marker?.address, stops: marker?.limits };
    }
    const run = keyRun.current;
    if (!run) return;
    const beat = tuningBeatLength(run.clock, run.frame);
    const nudge = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? beat ?? 10 : 1);
    const sample = tuningNudge(run.clock, dock.resolve, knob.id, run.frame, nudge, run.marker);
    run.frame = sample.frame;
    gesture.preview(() => ({ ...sample, label: edgeTime(label, sample.frame, run.start, dock.resolved.fps, stopAt(run.stops, sample.frame)) }));
  };
  const finishKeys = () => {
    if (!keyRun.current) return;
    keyRun.current = null;
    gesture.finish();
  };
  const release = (e: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointer !== e.pointerId) return;
    if (!gesture.active.current) { drag.current = null; return; }
    pointerMove(e);
    const landedOnMarker = marker && Math.round(drag.current.raw) === drag.current.origin;
    drag.current = null;
    gesture.finish();
    if (landedOnMarker) dock.onSeek(frame);
  };
  return <UnstyledButton fz="xs" disabled={dock.disabled} aria-label={`Drag ${label}`} title={`${label} · ${tuningTime(frame, dock.resolved.fps)}`}
    role="slider" aria-valuemin={marker?.limits?.min?.frame ?? 0} aria-valuemax={marker?.limits?.max?.frame ?? dock.resolved.frames - 1} aria-valuenow={frame} aria-valuetext={tuningTime(frame, dock.resolved.fps)}
    onClick={e => { if (marker && e.detail === 0) dock.onSeek(frame); }}
    onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={release} onLostPointerCapture={() => {
      if (drag.current) { drag.current = null; gesture.cancel(); }
    }} onPointerCancel={gesture.cancel} onKeyDownCapture={keyDown} onKeyUpCapture={e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.stopPropagation(); finishKeys(); }
    }} onBlur={finishKeys}
    {...stylex.props(marker ? s.beatMarker(marker.row) : s.grip, s.at(`${Math.min(100, Math.max(0, (frame-start) / frames * 100))}%`))}>
    {marker ? label : <Box component="span" {...stylex.props(s.handle)} />}
  </UnstyledButton>;
}
