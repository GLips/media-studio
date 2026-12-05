import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { ChevronsLeftRight } from 'lucide-react';
import { useRef, type PointerEvent } from 'react';
import { colors, radius, spacing } from '#web/shared/ui/theme.stylex.ts';

const styles = stylex.create({
  grip: { position: 'absolute', insetBlock: 0, width: spacing.row, transform: 'translateX(-50%)', touchAction: 'none', cursor: 'ew-resize',
    display: 'grid', placeItems: 'center', zIndex: 2 },
  left: (n: number) => ({ left: `${n * 100}%` }),
  rule: { position: 'absolute', insetBlock: 0, width: '1px', backgroundColor: colors.cream },
  handle: { position: 'relative', width: spacing.row, height: spacing.row, display: 'grid', placeItems: 'center', borderRadius: radius.pill,
    color: colors.ground, backgroundColor: colors.cream },
});

/** An aperture across both full-sized panes. Keyboard and pointer both move the same divider. */
export function TuningCompareWipe({ position, move }: { position: number; move: (n: number) => void }) {
  const origin = useRef<number | null>(null);
  function drag(event: PointerEvent<HTMLElement>) {
    const rect = event.currentTarget.parentElement?.getBoundingClientRect();
    if (origin.current === null || !rect?.width) return;
    move(Math.min(.98, Math.max(.02, (event.clientX - rect.left) / rect.width)));
  }
  return <UnstyledButton role="slider" aria-label="Comparison wipe" aria-valuemin={2} aria-valuemax={98} aria-valuenow={Math.round(position * 100)}
    onPointerDown={event => { origin.current = position; event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={drag}
    onPointerUp={event => { drag(event); origin.current = null; }} onLostPointerCapture={() => { if (origin.current !== null) { move(origin.current); origin.current = null; } }}
    onKeyDown={event => {
      if (event.key === 'Escape' && origin.current !== null) { move(origin.current); origin.current = null; }
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') move(Math.max(.02, Math.min(.98, position + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? .1 : .01))));
      else return;
      event.preventDefault(); event.stopPropagation();
    }} {...stylex.props(styles.grip, styles.left(position))}><Box {...stylex.props(styles.rule)}/><Box {...stylex.props(styles.handle)}><ChevronsLeftRight size={15}/></Box></UnstyledButton>;
}
