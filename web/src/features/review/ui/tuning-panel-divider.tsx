import { Box } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useRef } from 'react';
import { colors, spacing } from '#web/shared/ui/theme.stylex.ts';

const styles = stylex.create({
  bar: {
    flexShrink: 0, touchAction: 'none', display: 'grid', placeItems: 'center',
    backgroundColor: { default: colors.panel, ':hover': colors.raised, ':focus-visible': colors.raised },
  },
  vertical: { width: spacing.gap, cursor: 'col-resize' },
  horizontal: { height: spacing.gap, width: '100%', cursor: 'row-resize' },
  verticalMark: { width: spacing.hairline, height: spacing.row, backgroundColor: colors.mark },
  horizontalMark: { height: spacing.hairline, width: spacing.row, backgroundColor: colors.mark },
});

/** Resize the panel below or to the right of the divider. Arrow keys move the divider in the same direction. */
export function TuningPanelDivider({ axis, label, value, min, max, onChange }: {
  axis: 'width' | 'height'; label: string; value: number; min: number; max: number; onChange: (value: number) => void;
}) {
  const start = useRef<{ offset: number; value: number; pointer: number } | null>(null);
  const vertical = axis === 'width';
  const bound = (n: number) => Math.max(min, Math.min(max, Math.round(n)));
  return <Box role="separator" tabIndex={0} aria-label={label} title={label}
    aria-orientation={vertical ? 'vertical' : 'horizontal'} aria-valuenow={bound(value)}
    aria-valuetext={`${bound(value)} pixels`} aria-valuemin={min} aria-valuemax={max}
    {...stylex.props(styles.bar, vertical ? styles.vertical : styles.horizontal)}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = { offset: vertical ? event.clientX : event.clientY, value: bound(value), pointer: event.pointerId };
    }}
    onPointerMove={event => {
      const grab = start.current;
      if (grab?.pointer === event.pointerId) onChange(bound(grab.value + grab.offset - (vertical ? event.clientX : event.clientY)));
    }}
    onLostPointerCapture={() => { start.current = null; }}
    onKeyDown={event => {
      const step = event.shiftKey ? 80 : 16;
      const changes = { [vertical ? 'ArrowLeft' : 'ArrowUp']: value + step, [vertical ? 'ArrowRight' : 'ArrowDown']: value - step, Home: min, End: max };
      const next = changes[event.key];
      if (next === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      onChange(bound(next));
    }}>
    <Box aria-hidden {...stylex.props(vertical ? styles.verticalMark : styles.horizontalMark)} />
  </Box>;
}
