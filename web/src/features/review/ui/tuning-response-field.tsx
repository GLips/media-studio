import { Box, Group, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { responseCurveAt, type TuningResponseCurve } from '#lib/platform/tuning/models/response-curve.ts';
import type { TuningKnob, TuningPoint, TuningResolvedLane, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { colors, radius, spacing } from '#web/shared/ui/theme.stylex.ts';
import { addResponsePoint, moveResponsePoint, nextResponsePoint } from './tuning-response-points.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

type Props = {
  knob: TuningKnob; value: TuningResponseCurve; values: TuningValues; disabled: boolean; lane: TuningResolvedLane;
  frame: number; begin: () => void; preview: (curve: TuningResponseCurve, frame?: number) => void;
  land: (curve: TuningResponseCurve) => void; cancel: () => void; seek?: (frame: number) => void;
};
const styles = stylex.create({
  plot: { position: 'relative', height: '152px', backgroundColor: colors.ground, borderRadius: radius.control, touchAction: 'none', cursor: 'crosshair' },
  svg: { display: 'block', width: '100%', height: '100%', pointerEvents: 'none' },
  handle: { position: 'absolute', display: 'grid', placeItems: 'center', width: spacing.rowDense, height: spacing.rowDense,
    transform: 'translate(-50%, -50%)', cursor: 'grab', touchAction: 'none' },
  at: (x: number, y: number) => ({ left: `${x}%`, top: `${y}%` }),
  dot: { width: '8px', height: '8px', borderRadius: radius.pill, backgroundColor: colors.ground, borderStyle: 'solid',
    borderWidth: '2px', borderColor: colors.cream },
  selected: { backgroundColor: colors.cream },
});
const px = (x: number) => 5 + 90 * x;
const pct = (x: number) => `${Math.round(100 * x)}%`;
type Drag = { pointer: number; index: number; seed: TuningResponseCurve; curve: TuningResponseCurve; started: boolean;
  cancel: () => void; rect: DOMRect; low: number; high: number; from?: number; end?: number; raf?: number; start: TuningPoint };

function cancelDrag(g: Drag | null) {
  if (g?.raf !== undefined) cancelAnimationFrame(g.raf);
  if (g?.started) g.cancel();
}

function at(e: PointerEvent, g: Pick<Drag, 'rect' | 'low' | 'high'>) {
  const x = ((e.clientX - g.rect.left) / g.rect.width * 100 - 5) / 90;
  const y = g.low + (91 - (e.clientY - g.rect.top) / g.rect.height * 100) / 82 * (g.high - g.low);
  return { x, y };
}

/** A knot controls time and displacement; dragging parks the picture at the matching authored frame. */
export function TuningResponseField({ knob, value, values, disabled, lane, frame, begin, preview, land, cancel, seek }: Props) {
  const [selected, choose] = useState(0);
  const active = useRef<Drag | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const focusIndex = useRef<number | null>(null);
  const span = lane.intervals.find(run => run.from <= frame && frame < run.end) ?? lane.intervals[0];
  const frameAt = (x: number) => span && Math.round(span.from + x * (span.end - 1 - span.from));
  const { points } = value, index = Math.min(selected, points.length - 1);
  const trace = useMemo(() => {
    const xs = [...new Set([...points.map(point => point.x), ...Array.from({ length: 65 }, (_, i) => i / 64)])].toSorted((a, b) => a - b);
    return xs.map(x => ({ x, y: responseCurveAt(value, x) }));
  }, [points, value]);
  const motions = useMemo(() => {
    if (lane.curve && span) return lane.curve.filter(p => p.frame >= span.from && p.frame < span.end)
      .map(p => ({ x: (p.frame - span.from) / Math.max(1, span.end - 1 - span.from), y: p.value }));
    const sample = knob.editor.response;
    return sample ? trace.map(({ x }) => ({ x, y: sample(value, x, values) })) : [];
  }, [lane.curve, span, knob, trace, value, values]);
  const heights = motions.map(p => p.y);
  const low = Math.min(0, ...heights), high = Math.max(1, ...heights);
  const py = (y: number) => 91 - 82 * (y - low) / (high - low);
  const curveLine = trace.map(p => `${px(p.x)},${py(p.y)}`).join(' ');
  const motionLine = motions.length && motions.map(p => `${px(p.x)},${py(p.y)}`).join(' ');
  const now = span && frame >= span.from && frame < span.end ? (frame - span.from) / Math.max(1, span.end - 1 - span.from) : undefined;
  useLayoutEffect(() => {
    if (disabled && active.current) {
      const g = active.current;
      active.current = null;
      cancelDrag(g);
    }
    if (focusIndex.current === null) return;
    plot.current?.querySelector<HTMLButtonElement>(`[data-point="${focusIndex.current}"]`)?.focus({ preventScroll: true });
    focusIndex.current = null;
  });
  useEffect(() => () => {
    const g = active.current;
    active.current = null;
    cancelDrag(g);
  }, []);
  function start(e: PointerEvent<HTMLDivElement>) {
    if (disabled || e.button !== 0 || active.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const location = at(e, { rect, low, high });
    const hit = e.target instanceof Element && e.target.closest<HTMLButtonElement>('button[data-point]');
    const next = hit ? { curve: value, index: Number(hit.dataset.point) } : addResponsePoint(value, location);
    const point = next.curve.points[next.index];
    const started = next.curve !== value;
    active.current = { ...next, seed: next.curve, pointer: e.pointerId, started, rect, low, high,
      start: { x: e.clientX, y: e.clientY }, cancel, from: span?.from, end: span?.end };
    choose(next.index);
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus({ preventScroll: true });
    if (started) { begin(); preview(next.curve, frameAt(point.x)); }
  }
  function move(e: PointerEvent) {
    const g = active.current;
    if (!g || disabled || e.pointerId !== g.pointer) return;
    const point = g.seed.points[g.index];
    g.curve = moveResponsePoint(g.seed, g.index, {
      x: point.x + (e.clientX - g.start.x) / (g.rect.width * .90),
      y: point.y - (e.clientY - g.start.y) / (g.rect.height * .82) * (g.high - g.low),
    });
    if (!g.started) {
      if (g.curve === g.seed) return;
      begin();
      g.started = true;
    }
    g.raf ??= requestAnimationFrame(() => {
      g.raf = undefined;
      preview(g.curve, frameAtPoint(g));
    });
  }
  function end(save: boolean) {
    const g = active.current;
    if (!g) return;
    active.current = null;
    if (!save || disabled) { cancelDrag(g); return; }
    if (g.raf !== undefined) cancelAnimationFrame(g.raf);
    const f = frameAtPoint(g);
    if (g.started) { preview(g.curve, f); land(g.curve); }
    else if (f !== undefined) seek?.(f);
  }
  function apply(curve: TuningResponseCurve, i: number) {
    focusIndex.current = i;
    choose(i);
    const f = frameAt(curve.points[i].x);
    if (curve !== value) { begin(); preview(curve, f); land(curve); }
    else if (f !== undefined) seek?.(f);
  }
  function remove(i: number) {
    if (i > 0 && i < points.length - 1) apply({ ...value, points: points.toSpliced(i, 1) }, i - 1);
  }
  function key(e: KeyboardEvent, i: number) {
    if (e.key === 'Escape' && active.current) { e.stopPropagation(); end(false); return; }
    if (disabled || active.current || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault(); e.stopPropagation(); remove(i); return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const { x, y } = points[i], step = e.shiftKey ? .1 : .01;
    apply(moveResponsePoint(value, i, {
      x: x + step * (Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')),
      y: y + step * (Number(e.key === 'ArrowUp') - Number(e.key === 'ArrowDown')),
    }), i);
  }
  return <>
    <Text size="xs" c="dimmed">Click to add a point. Drag to shape the response, or use the arrow keys.</Text>
    <Box ref={plot} role="group" aria-label={`${knob.label} curve editor`} tabIndex={-1} {...stylex.props(styles.plot)}
      onPointerDown={start} onPointerMove={move} onPointerUp={e => {
        if (active.current?.pointer === e.pointerId) { move(e); end(true); }
      }}
      onPointerCancel={e => { if (active.current?.pointer === e.pointerId) end(false); }}
      onLostPointerCapture={e => { if (active.current?.pointer === e.pointerId) end(false); }}
      onKeyDown={e => key(e, index)}>
      <svg role="img" aria-label={`${knob.label} over time`} viewBox="0 0 100 100" preserveAspectRatio="none" {...stylex.props(styles.svg)}>
        {[0, .5, 1].map(y => <line key={y} x1={5} x2={95} y1={py(y)} y2={py(y)} vectorEffect="non-scaling-stroke" stroke={colors.line} />)}
        <polyline points={curveLine} fill="none" stroke={colors.cream} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {motionLine !== 0 && <polyline points={motionLine} fill="none" stroke={colors.mark} strokeDasharray="4 3" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
        {now !== undefined && <line x1={px(now)} x2={px(now)} y1={8} y2={92} stroke={colors.textMuted} vectorEffect="non-scaling-stroke" />}
      </svg>
      {points.map((point, i) => <UnstyledButton key={point.x} data-point={i} disabled={disabled}
        aria-label={`Point ${i + 1}, time ${pct(point.x)}, response ${pct(point.y)}`} aria-pressed={i === index}
        onFocus={() => choose(i)} onKeyDown={e => key(e, i)}
        {...stylex.props(styles.handle, styles.at(px(point.x), py(point.y)))}>
        <Box component="span" {...stylex.props(styles.dot, i === index && styles.selected)} />
      </UnstyledButton>)}
    </Box>
    <Group gap="gap" justify="space-between">
      <Text size="xs">{`Time ${pct(points[index].x)} · Response ${pct(points[index].y)}`}</Text>
      {motionLine !== 0 && <Text size="xs" c="dimmed">Dashed line shows motion</Text>}
    </Group>
    <Group gap="gap">
      <UnstyledButton fz="xs" disabled={disabled} {...stylex.props(s.textButton)} onClick={() => {
        const next = addResponsePoint(value, nextResponsePoint(value)); apply(next.curve, next.index);
      }}>Add point</UnstyledButton>
      <UnstyledButton fz="xs" disabled={disabled || index === 0 || index === points.length - 1}
        {...stylex.props(s.textButton)} onClick={() => remove(index)}>Remove point</UnstyledButton>
    </Group>
  </>;
}

function frameAtPoint(g: Drag) {
  return g.from !== undefined && g.end !== undefined ? Math.round(g.from + g.curve.points[g.index].x * (g.end - 1 - g.from)) : undefined;
}
