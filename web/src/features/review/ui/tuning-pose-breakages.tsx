import { Box, Text } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import type { ResolvedTuning } from '#lib/platform/tuning/models/tuning.ts';
import { colors, radius, spacing } from '#web/shared/ui/theme.stylex.ts';

const styles = stylex.create({
  surface: { position: 'absolute', inset: 0, pointerEvents: 'none' },
  mark: (x: number, y: number) => ({ position: 'absolute', left: `${100 * x}%`, top: `${100 * y}%`,
    width: '18px', height: '18px', transform: 'translate(-50%, -50%)', borderRadius: radius.pill,
    borderStyle: 'solid', borderWidth: '3px', borderColor: colors.danger }),
  list: { position: 'absolute', bottom: spacing.gap, left: spacing.gap, color: colors.danger, backgroundColor: colors.ground,
    paddingInline: spacing.gap, paddingBlock: spacing.tight, borderRadius: radius.control },
});

/** Mark the actual failed contacts while the director poses either take. Pointer events reach the grip underneath. */
export function TuningPoseBreakages({resolved, frame}: { resolved: ResolvedTuning<unknown>; frame: number }) {
  const broken = resolved.breakages?.(frame);
  if (!broken?.length) return null;
  return <Box aria-label="Rig breakage" {...stylex.props(styles.surface)}>
    {broken.map(({id, at}) => <Box key={id} aria-hidden="true" {...stylex.props(styles.mark(at.x, at.y))} />)}
    <Box {...stylex.props(styles.list)}>
      {broken.map(({id, label}) => <Text size="xs" key={id}>{label}</Text>)}
    </Box>
  </Box>;
}
