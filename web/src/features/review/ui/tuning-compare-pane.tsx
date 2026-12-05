import { Box, Group, Menu, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { Check, ChevronDown, Volume2, VolumeX } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TuningSeen, TuningTake } from '#lib/platform/tuning/models/tuning.ts';
import { colors, radius, spacing } from '#web/shared/ui/theme.stylex.ts';
import { Readout } from '#web/shared/ui/readout.tsx';

const styles = stylex.create({
  chip: { display: 'inline-flex', alignItems: 'center', gap: spacing.gap, color: colors.cream, backgroundColor: colors.panel,
    borderRadius: radius.control, borderStyle: 'solid', borderWidth: '1px', borderColor: colors.line, pointerEvents: 'auto' },
  badge: { width: spacing.rowDense, height: spacing.rowDense, display: 'grid', placeItems: 'center', marginInlineStart: spacing.tight, backgroundColor: colors.raised, borderRadius: radius.control },
  select: { display: 'flex', alignItems: 'center', gap: spacing.tight, paddingBlock: spacing.tight, paddingInlineEnd: spacing.tight },
  listen: { display: 'flex', alignItems: 'center', paddingInline: spacing.tight, alignSelf: 'stretch', color: colors.dim,
    borderInlineStartStyle: 'solid', borderInlineStartWidth: '1px', borderInlineStartColor: colors.line },
  quality: { paddingInlineStart: spacing.tight, color: colors.textMuted },
  heard: { color: colors.cream, paddingInline: spacing.gap, gap: spacing.tight },
});

export type TuningPane = { side: TuningSeen['side']; take: TuningTake; editable: boolean; audible: boolean };

type Props = {
  pane: TuningPane;
  quality: string;
  takes: readonly TuningTake[];
  choose: (take: TuningTake) => void;
  withCurrent: () => void;
  listen?: () => void;
  label?: ReactNode;
};

/** Each side keeps its own take and quality label, including when both sides share a single wipe aperture. */
export function TuningComparePane({ pane, quality, takes, choose, withCurrent, listen, label }: Props) {
  const { side, take, audible } = pane;
  return <Group wrap="nowrap" gap={0} {...stylex.props(styles.chip)}>
    <Box {...stylex.props(styles.badge)}><Readout bright>{label ?? side}</Readout></Box>
    <Menu position="bottom-start" withinPortal>
      <Menu.Target><UnstyledButton aria-label={`Choose take for ${side}, ${take.label}`} {...stylex.props(styles.select)}>
        <Text component="span" fw={600}>{take.label}</Text><Text component="span" size="xs" {...stylex.props(styles.quality)}>· {quality}</Text><ChevronDown size={12} />
      </UnstyledButton></Menu.Target>
      <Menu.Dropdown>{takes.map(option => <Menu.Item key={option.key} onClick={() => choose(option)} rightSection={option.key === take.key ? <Check size={13} /> : undefined}>{option.label}</Menu.Item>)}
        <Menu.Divider/><Menu.Item onClick={withCurrent}>Compare with current</Menu.Item>
      </Menu.Dropdown>
    </Menu>
    {listen && <UnstyledButton aria-label={`Listen to ${side}`} aria-pressed={audible} title={audible ? `Audio from ${side}` : `Listen to ${side}`} onClick={listen}
      {...stylex.props(styles.listen, audible && styles.heard)}>{audible ? <><Volume2 size={13}/><Text component="span" size="xs">Audio</Text></> : <VolumeX size={13}/>}</UnstyledButton>}
  </Group>;
}
