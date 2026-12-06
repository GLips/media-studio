import type { TuningJson } from '#lib/platform/tuning/models/tuning.ts';
import { tuningGripMarkOf } from '#lib/platform/tuning/studio/tuning-field.ts';
import { tuningColor } from '#lib/platform/tuning/models/color-knob.ts';
import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { TuningPictureGesture, type TuningGripInput } from './tuning-picture-gesture.ts';
import { colors, fonts, radius, spacing } from '#web/shared/ui/theme.stylex.ts';

const styles = stylex.create({
  handle: {
    position: 'absolute', width: '26px', height: '26px', transform: 'translate(-50%, -50%)', display: 'grid', placeItems: 'center',
    touchAction: 'none', backgroundColor: 'transparent', color: colors.cream, borderRadius: radius.control, zIndex: 1,
  },
  edge: (height: number) => ({ height: `${100 * height}%` }),
  guide: { position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' },
  joint: { borderRadius: radius.pill },
  ink: (color: string) => ({ backgroundColor: color, width: '16px', height: '16px', borderRadius: radius.pill }),

  x: { cursor: 'ew-resize' },
  y: { cursor: 'ns-resize' },
  both: { cursor: 'move' },
  at: (x: number, y: number) => ({ left: `${x * 100}%`, top: `${y * 100}%` }),
  square: {
    width: '10px', height: '10px', backgroundColor: colors.cream, borderColor: colors.ground, borderWidth: '1px', borderStyle: 'solid',
    outlineColor: colors.cream, outlineWidth: '1px', outlineStyle: 'solid',
  },
  bubble: {
    position: 'absolute', top: 'calc(50% + 12px)', left: '50%', transform: 'translateX(-50%)', pointerEvents: 'none', whiteSpace: 'nowrap',
    borderRadius: radius.control, backgroundColor: colors.cream, color: colors.ground,
    fontFamily: fonts.mono, fontVariantNumeric: 'tabular-nums', paddingInline: spacing.gap, paddingBlock: spacing.tight,
  },
  alignLeft: { transform: 'translateX(0)' },
  alignRight: { transform: 'translateX(-100%)' },
  above: { top: 'auto', bottom: 'calc(50% + 12px)' },
});

const directions = { x: '↔', y: '↕', both: '↔ ↕' };
const format = (value: number) => Number(value.toFixed(3)).toString();

/** The inverse belongs to the resolution at grab. Scale each new pointer delta independently for modifier changes. */
export function TuningPictureGrip(props: TuningGripInput & { verb: string; sample?: TuningJson; edgeHeight?: number }) {
  const cancelled = useRef(false);
  const gesture = useRef<TuningPictureGesture | null>(null);
  const [over, hover] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [startValue, setStartValue] = useState<number | null>(null);
  const { grip, values, knob } = props;
  function begin(pointer?: { id: number; x: number; y: number; width: number; height: number }) {
    const g = new TuningPictureGesture(props, pointer);
    gesture.current = g;
    const start = props.sample ?? values[knob.id];
    setDragging(true);
    setStartValue(typeof start === 'number' ? start : null);
    return g;
  }
  function end(commit: boolean) {
    if (gesture.current && commit) props.onSelectGrip?.(grip);
    gesture.current?.finish(commit);
    gesture.current = null;
    setDragging(false);
    setStartValue(null);
  }
  const attach = useCallback(() => () => { gesture.current?.finish(false); }, []);
  function move(e: PointerEvent<HTMLButtonElement>) {
    let gain = 1;
    if (e.shiftKey) gain = e.altKey ? 4 : 0.25;
    gesture.current?.move(e.pointerId, e.clientX, e.clientY, gain);
  }
  function keyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === 'Escape' && gesture.current) {
      e.preventDefault();
      e.stopPropagation();
      cancelled.current = true;
      end(false);
      return;
    }
    const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
    const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
    if (!(dx || dy)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!(dx && grip.axis !== 'y' || dy && grip.axis !== 'x')) return;
    const g = gesture.current ?? begin();
    g.nudge(dx, dy, e.shiftKey ? 10 : 1);
  }
  const current = props.sample ?? values[knob.id];
  const bubble = stylex.props(styles.bubble, grip.at.x < 0.2 && styles.alignLeft, grip.at.x > 0.8 && styles.alignRight, grip.at.y > 0.88 && styles.above);
  const mark = tuningGripMarkOf(knob, current);
  const delta = startValue !== null && typeof current === 'number' ? current - startValue : null;
  const atBound = current === knob.editor.min || current === knob.editor.max;
  const ink = knob.editor.view === 'color' && typeof current === 'string' ? tuningColor(current, knob.editor.swatches ?? []) : undefined;
  return <>
    {grip.guide && <svg aria-hidden="true" viewBox="0 0 1 1" preserveAspectRatio="none" {...stylex.props(styles.guide)}>
      <polyline points={grip.guide.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke={colors.ground} strokeWidth="3" vectorEffect="non-scaling-stroke"/>
      <polyline points={grip.guide.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke={colors.cream} strokeDasharray="3 3" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/>
    </svg>}
    <UnstyledButton data-tuning-grip={knob.id} ref={attach} onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)} onFocus={() => hover(true)} aria-label={`${props.verb} · ${knob.label}`} {...stylex.props(styles.handle, props.edgeHeight !== undefined && styles.edge(props.edgeHeight), styles[grip.axis], styles.at(grip.at.x, grip.at.y))}
      onPointerDown={e => {
        if (e.button !== 0 || gesture.current) return;
        e.stopPropagation();
        const box = e.currentTarget.parentElement?.getBoundingClientRect();
        if (!box?.width || !box.height) return;
        begin({ id: e.pointerId, x: e.clientX, y: e.clientY, width: box.width, height: box.height });
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => { if (gesture.current) { e.stopPropagation(); move(e); } }}
      onPointerUp={e => {
        if (gesture.current?.pointerId !== e.pointerId) return;
        e.stopPropagation();
        move(e);
        end(true);
      }}
      onPointerCancel={() => end(false)} onLostPointerCapture={() => end(false)}
      onKeyDownCapture={keyDown} onKeyUpCapture={e => {
        if (e.key === 'Escape' && cancelled.current) { cancelled.current = false; e.stopPropagation(); }
        if (e.key.startsWith('Arrow')) { e.stopPropagation(); if (gesture.current) end(true); }
      }}
      onBlur={() => { hover(false); if (gesture.current?.pointerId === undefined) end(true); }}>
      {mark ?? <Box component="span" {...stylex.props(styles.square, grip.guide && styles.joint, ink !== undefined && styles.ink(ink))} />}
      {!dragging && ((!grip.guide && knob.editor.view !== 'property') || over) && <Box component="span" fz="xs" {...bubble}>{over ? props.verb : knob.label} {directions[grip.axis]}</Box>}
      {dragging && typeof current === 'string' && <Box component="span" fz="xs" {...bubble}>{current}</Box>}
      {dragging && startValue !== null && typeof current === 'number' && <Box component="span" fz="xs" {...bubble}>
        {format(current)}{knob.unit} · {delta !== null && delta >= 0 ? '+' : ''}{format(delta ?? 0)}{atBound ? ' · limit' : ''}
      </Box>}
    </UnstyledButton>
  </>;
}
