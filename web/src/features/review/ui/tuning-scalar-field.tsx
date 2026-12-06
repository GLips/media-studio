import { Box } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { colors, spacing } from '#web/shared/ui/theme.stylex.ts';

const styles = stylex.create({
  track: { position: 'relative', display: 'flex', alignItems: 'center', height: spacing.row, marginInline: spacing.tight },
  range: { width: '100%', margin: 0, height: spacing.rowDense, accentColor: colors.cream, cursor: 'ew-resize' },

});
type FieldProps = {
  label: string;
  min: number;
  max: number;
  step?: number;
  display?: string;
  accepts?: (value: number) => boolean;
  value: number;
  disabled: boolean;
  begin: () => void;
  preview: (value: number) => void;
  land: (value: number) => void;
  cancel: () => void;
};
const sliderKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageUp', 'PageDown']);

/** The bounded scalar is also available when its projected object is off screen. One press or key run lands once. */
export function TuningScalarField({ label, min, max, step, display, accepts, value, disabled, begin, preview, land, cancel }: FieldProps) {
  const active = useRef<{ start: number; last: number; raf?: number } | null>(null);
  useEffect(
    () => () => {
      if (active.current?.raf !== undefined) cancelAnimationFrame(active.current.raf);
    },
    [],
  );

  function start() {
    if (active.current) return;
    active.current = { start: value, last: value };
    begin();
  }
  function update(next: number) {
    const g = active.current;
    if (!g || (accepts && !accepts(next))) return;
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
    if (save && g.last !== g.start) { preview(g.last); land(g.last); }
    else cancel();
  }
  function key(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      end(false);
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    if (!sliderKeys.has(e.key)) return;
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
        aria-label={label}
        aria-valuetext={display ?? String(value)}
        type="range"
        min={min}
        max={max}
        step={step ?? 'any'}
        value={value}
        disabled={disabled || max <= min}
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
