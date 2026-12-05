import { tuningTime } from './tuning-time.ts';
import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { isTuningCurve } from '#lib/platform/tuning/models/tuning-curve.ts';
import type { TuningCurveValue, TuningKnob, TuningResolvedLane } from '#lib/platform/tuning/models/tuning.ts';
import { colors } from '#web/shared/ui/theme.stylex.ts';
import type { TuningLanesProps } from './tuning-lane-clock.ts';
import { laneStyles as s } from './tuning-lane-styles.ts';
import type { TuningLaneGesture } from './use-tuning-lane-gesture.ts';

type Cubic = Exclude<TuningCurveValue, 'original'>;
const graphX = (x: number) => 3 + 94 * x;
const graphY = (y: number) => 80 - 60 * y;

const clamp = (v: number, min: number, max: number) => Number(Math.min(max, Math.max(min, v)).toFixed(4));

const sameCubicEase = (a: TuningCurveValue, b: TuningCurveValue) => {
  if (a === 'original' || b === 'original') return a === b;
  return a.x1 === b.x1 && a.y1 === b.y1 && a.x2 === b.x2 && a.y2 === b.y2;
};

function trace(lane?: TuningResolvedLane) {
  const samples = lane?.curve;
  if (!samples?.length) return '';
  const start = samples[0].frame, span = Math.max(1, samples[samples.length - 1].frame - start);
  return samples.map(({ frame, value }) => `${graphX((frame - start) / span)},${graphY(value)}`).join(' ');
}

type CurveProps = {
  dock: TuningLanesProps; knob: TuningKnob; lane: TuningResolvedLane; gesture: TuningLaneGesture;
};

export function TuningLaneCurve({ dock, knob, lane, gesture }: CurveProps) {
  const [activeIndex, setActiveIndex] = useState<1 | 2>();
  const handle = useRef<{ index: 1 | 2; rect: DOMRect; curve: Cubic; pointer?: number } | null>(null);
  const baseline = dock.baseline.lanes.find(l => l.id === knob.id);
  const curve = dock.values[knob.id];
  const value = isTuningCurve(curve) ? curve : 'original';
  const shape = value === 'original' ? undefined : value;
  const original = isTuningCurve(knob.initial) ? knob.initial : 'original';
  const authored = dock.presets?.find(take => {
    const preset = take.values[knob.id];
    return isTuningCurve(preset) && sameCubicEase(value, preset);
  });
  const shapeName = sameCubicEase(value, original) ? 'Source' : authored?.label ?? 'Edited';
  const samples = lane.curve ?? [];
  const start = samples[0]?.frame ?? 0, end = samples.at(-1)?.frame ?? start + 1;
  const progress = samples.find(sample => sample.frame === dock.frame)?.value;
  const landPreset = (preset: TuningCurveValue) => {
    const values = { ...dock.values, [knob.id]: preset };
    dock.onBegin(knob.id);
    dock.onPreview(values, dock.frame);
    dock.onLand(values, knob.id);
  };
  const catchHandle = (index: 1 | 2, owner: HTMLButtonElement, pointer?: number) => {
    const rect = owner.parentElement?.getBoundingClientRect();
    if (!shape || !rect || gesture.active.current) return;
    setActiveIndex(index);
    handle.current = { index, rect, curve: shape, pointer };
    gesture.begin(knob.id, owner);
  };
  const move = (x: number, y: number) => {
    const grip = handle.current;
    if (!grip || !gesture.active.current) return;
    const nextX = grip.index === 1 ? clamp(x, 0, grip.curve.x2) : clamp(x, grip.curve.x1, 1);
    const nextY = clamp(y, -0.25, 1.25);
    const next = grip.index === 1 ? { ...grip.curve, x1: nextX, y1: nextY } : { ...grip.curve, x2: nextX, y2: nextY };
    grip.curve = next;
    const frame = Math.round(start + (end - start) * nextX);
    gesture.preview(() => ({ values: { ...dock.values, [knob.id]: next }, frame, label: `${tuningTime(frame, dock.resolved.fps)} · ${Math.round(nextY * 100)}%` }));
  };
  const pointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const grip = handle.current;
    if (!grip || grip.pointer !== e.pointerId) return;
    move((((e.clientX - grip.rect.left) / grip.rect.width) * 100 - 3) / 94, (80 - ((e.clientY - grip.rect.top) / grip.rect.height) * 100) / 60);
  };
  const finish = () => { handle.current = null; gesture.finish(); };
  const keyDown = (e: KeyboardEvent<HTMLButtonElement>, index: 1 | 2) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    if (!gesture.active.current) catchHandle(index, e.currentTarget);
    if (!handle.current) return;
    const { curve: active } = handle.current, step = e.shiftKey ? 0.1 : 0.01;
    move(active[`x${index}`] + step * (Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')),
      active[`y${index}`] + step * (Number(e.key === 'ArrowUp') - Number(e.key === 'ArrowDown')));
  };
  return <Box {...stylex.props(s.row)}>
    <Box {...stylex.props(s.graphChoices)}>
      {dock.presets?.map(take => {
        const preset = take.values[knob.id];
        if (!isTuningCurve(preset) || sameCubicEase(preset, original)) return null;
        return <UnstyledButton key={take.key} fz="sm" disabled={dock.disabled} {...stylex.props(s.tool)}
          onClick={() => landPreset(preset)}>{take.label}</UnstyledButton>;
      })}
      {!shape && <UnstyledButton fz="sm" disabled={dock.disabled} onClick={() => landPreset({ x1: 1/3, y1: 1/3, x2: 2/3, y2: 2/3 })} {...stylex.props(s.tool)}>Start linear curve</UnstyledButton>}
      <UnstyledButton fz="sm" disabled={dock.disabled || sameCubicEase(value, original)} onClick={() => landPreset(original)} {...stylex.props(s.tool)}>Restore source curve</UnstyledButton>
    </Box>
    <Box {...stylex.props(s.graphPanel)}><Box {...stylex.props(s.plot)}><Box aria-label="Progress over time" {...stylex.props(s.graph)}>
      <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" {...stylex.props(s.curve)}>
        {[0, 0.25, 0.5, 0.75, 1].map(t => <line key={t} x1={graphX(t)} x2={graphX(t)} y1={6} y2={94} stroke={colors.line} strokeDasharray="1 4" vectorEffect="non-scaling-stroke" />)}
        {[0, 0.5, 1].map(y => <line key={y} x1={3} x2={97} y1={graphY(y)} y2={graphY(y)} stroke={colors.line} vectorEffect="non-scaling-stroke" />)}
        <polyline points={trace(baseline)} fill="none" stroke={colors.dim} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
        <polyline points={trace(lane)} fill="none" stroke={colors.cream} strokeWidth={1.8} vectorEffect="non-scaling-stroke" />
        {shape && <path d={`M3 80 L${graphX(shape.x1)} ${graphY(shape.y1)} M97 20 L${graphX(shape.x2)} ${graphY(shape.y2)}`}
          fill="none" stroke={colors.mark} vectorEffect="non-scaling-stroke" />}
      </svg>
      <Box aria-hidden {...stylex.props(s.endDot, s.place('3%', '80%'))} />
      <Box aria-hidden {...stylex.props(s.endDot, s.place('97%', '20%'))} />
      {progress !== undefined && <Box aria-hidden {...stylex.props(s.dot, s.place(`${graphX((dock.frame - start) / Math.max(1, end - start))}%`, `${graphY(progress)}%`))} />}
      {shape && ([1, 2] as const).map(index =>
        <UnstyledButton key={index} aria-label={`Tangent ${index}`} disabled={dock.disabled}
          onPointerDown={e => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.focus();
            catchHandle(index, e.currentTarget, e.pointerId);
          }}
          onPointerMove={pointerMove} onPointerUp={e => { if (handle.current?.pointer === e.pointerId) { pointerMove(e); finish(); } }}
          onLostPointerCapture={() => { if (handle.current) { handle.current = null; gesture.cancel(); } }}
          onKeyDownCapture={e => keyDown(e, index)} onKeyUpCapture={e => { if (e.key.startsWith('Arrow')) { e.stopPropagation(); finish(); } }}
          onBlur={() => { if (handle.current && handle.current.pointer === undefined) finish(); }}
          {...stylex.props(s.tangent, s.place(`${graphX(shape[`x${index}`])}%`, `${graphY(shape[`y${index}`])}%`))}>
          <Box component="span" {...stylex.props(s.tangentDot)} />
          {gesture.readout && activeIndex === index && <Box component="span" fz="xs" {...stylex.props(s.tip)}>{gesture.readout}</Box>}
        </UnstyledButton>)}
    </Box><Box fz="xs" {...stylex.props(s.axis)}><Box component="span">{tuningTime(start, dock.resolved.fps)}</Box><Box component="span">{tuningTime(end, dock.resolved.fps)}</Box></Box></Box>
    <Box {...stylex.props(s.legend)}>
      <Box component="strong" fz="sm">Motion progress</Box>
      <Box fz="xs" {...stylex.props(s.mono)}>{tuningTime(end - start, dock.resolved.fps)}</Box>
      <Box fz="xs" {...stylex.props(s.legendRow)}><Box component="span" {...stylex.props(s.legendLine)}/>{shapeName}</Box>
      {shape && <Box fz="xs" {...stylex.props(s.legendRow)}><Box component="span" {...stylex.props(s.legendLine, s.legendGhost)}/>Source</Box>}
    </Box></Box>
  </Box>;
}
