import { Box } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { TuningKnob } from '#lib/platform/tuning/models/tuning.ts';
import { colors, spacing } from '#web/shared/ui/theme.stylex.ts';

const styles = stylex.create({
  track: { position: 'relative', display: 'flex', alignItems: 'center', height: spacing.row, marginInline: spacing.tight },
  range: { width: '100%', margin: 0, height: spacing.rowDense, accentColor: colors.cream, cursor: 'ew-resize' },

});
type FieldProps = {
  knob: TuningKnob;
  bounds?: { min: number; max: number };
  value: number;
  disabled: boolean;
  begin: () => void;
  preview: (value: number) => void;
  land: (value: number) => void;
  cancel: () => void;
};
const sliderKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageUp', 'PageDown']);

/** The bounded scalar is also available when its projected object is off screen. One press or key run lands once. */
export function TuningScalarField({ knob, bounds, value, disabled, begin, preview, land, cancel }: FieldProps) {
  const { min, max } = bounds ?? knob.editor, { step } = knob.editor;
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
    if (!sliderKeys.has(e.key) || min === undefined || max === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    start();
    const down = ['ArrowLeft', 'ArrowDown', 'PageDown'].includes(e.key);
    const stride = (step ?? (max - min) / 100) * (e.shiftKey || e.key.startsWith('Page') ? 10 : 1);
    const top = step ? min + step * Math.floor((max - min) / step + 1e-8) : max;
    let next = (active.current?.last ?? value) + (down ? -stride : stride);
    if (e.key === 'Home') next = min;
    if (e.key === 'End') next = top;
    update(Number(Math.min(top, Math.max(min, next)).toFixed(9)));
  }
  return (
    <Box {...stylex.props(styles.track)}>
      <Box
        component="input"
        aria-label={knob.label}
        aria-valuetext={`${Number(value.toFixed(4))} ${knob.unit ?? ''}`.trim()}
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
          if (sliderKeys.has(e.key)) {
            e.stopPropagation();
            end(true);
          }
        }}
      />
    </Box>
  );
}
