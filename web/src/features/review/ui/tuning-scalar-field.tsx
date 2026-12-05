import { Box } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { TuningKnob } from '#lib/platform/tuning/models/tuning.ts';
import { colors, spacing } from '#web/shared/ui/theme.stylex.ts';

const styles = stylex.create({
  track: { position: 'relative', display: 'flex', alignItems: 'center', height: spacing.row, marginInline: spacing.tight },
  range: { width: '100%', margin: 0, height: spacing.rowDense, accentColor: colors.cream, cursor: 'ew-resize' },
  ghost: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    pointerEvents: 'none',
    borderInlineStartWidth: '1px',
    borderInlineStartStyle: 'dotted',
    borderInlineStartColor: colors.dim,
  },
  at: (percent: number) => ({ left: `${percent}%` }),
});
type FieldProps = {
  knob: TuningKnob;
  value: number;
  disabled: boolean;
  begin: () => void;
  preview: (value: number) => void;
  land: (value: number) => void;
  cancel: () => void;
};
const arrows = new Set(['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp']);

/** The bounded scalar is also available when its projected object is off screen. One press or key run lands once. */
export function TuningScalarField({ knob, value, disabled, begin, preview, land, cancel }: FieldProps) {
  const { min, max, step } = knob.editor;
  const active = useRef<{ start: number; last: number; raf?: number } | null>(null);
  useEffect(
    () => () => {
      if (active.current?.raf !== undefined) cancelAnimationFrame(active.current.raf);
    },
    [],
  );
  if (min === undefined || max === undefined || max <= min) return null;
  function start() {
    if (active.current) return;
    active.current = { start: value, last: value };
    begin();
  }
  function update(next: number) {
    const g = active.current;
    if (!g || !knob.editor.validate(next)) return;
    g.last = next;
    g.raf ??= requestAnimationFrame(() => {
      g.raf = undefined;
      preview(g.last);
    });
  }
  function end(save: boolean) {
    const g = active.current;
    if (!g) return;
    active.current = null;
    if (g.raf !== undefined) cancelAnimationFrame(g.raf);
    if (save && g.last !== g.start) land(g.last);
    else cancel();
  }
  function key(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      end(false);
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    if (!arrows.has(e.key) || min === undefined || max === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    start();
    const direction = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 1;
    const next = (active.current?.last ?? value) + direction * (step ?? (max - min) / 100) * (e.shiftKey ? 10 : 1);
    update(Math.min(max, Math.max(min, Number(next.toFixed(9)))));
  }
  return (
    <Box {...stylex.props(styles.track)}>
      <Box
        component="input"
        aria-label={knob.label}
        type="range"
        min={min}
        max={max}
        step={step ?? 'any'}
        value={value}
        disabled={disabled}
        {...stylex.props(styles.range)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          start();
        }}
        onChange={(e) => {
          start();
          update(e.currentTarget.valueAsNumber);
        }}
        onPointerUp={() => end(true)}
        onLostPointerCapture={() => end(false)}
        onPointerCancel={() => end(false)}
        onBlur={() => end(true)}
        onKeyDown={key}
        onKeyUp={(e) => {
          if (arrows.has(e.key)) {
            e.stopPropagation();
            end(true);
          }
        }}
      />
      {typeof knob.initial === 'number' && (
        <Box aria-hidden {...stylex.props(styles.ghost, styles.at(((knob.initial - min) / (max - min)) * 100))} />
      )}
    </Box>
  );
}
