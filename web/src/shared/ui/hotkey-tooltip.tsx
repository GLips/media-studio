import { Group, Kbd, Stack, Text, Tooltip } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import type { ReactElement } from 'react';
import { colors, fonts, typography } from './theme.stylex.ts';
import { useHotkeyLabel } from './use-hotkey-label.ts';

const styles = stylex.create({
  kbd: { fontFamily: fonts.mono, fontSize: typography.readout, color: colors.dim, backgroundColor: 'transparent' },
  hint: { maxWidth: '260px', color: colors.dim, whiteSpace: 'normal' },
});

/** The tooltip's text, mounted only while it shows, so a screen's many buttons don't each watch the registry. */
function HotkeyTooltipKeys({ name, hotkey }: { readonly name: string; readonly hotkey: string }) {
  const keys = useHotkeyLabel(hotkey);
  return (
    <Group gap="tight" wrap="nowrap">
      <Text size="sm" component="span">{name}</Text>
      {keys && <Kbd size="xs" {...stylex.props(styles.kbd)}>{keys}</Kbd>}
    </Group>
  );
}

function HotkeyTooltipLabel({ name, hotkey, hint }: { readonly name: string; readonly hotkey: string | undefined; readonly hint: string | undefined }) {
  const head = hotkey === undefined ? <Text size="sm" component="span">{name}</Text> : <HotkeyTooltipKeys name={name} hotkey={hotkey} />;
  if (!hint) return head;
  return (
    <Stack gap={0}>
      {head}
      <Text size="xs" component="span" {...stylex.props(styles.hint)}>{hint}</Text>
    </Stack>
  );
}

type HotkeyTooltipProps = {
  readonly name: string;
  /** The registered action (its meta `name`) whose key the tooltip shows. Absent, a label with no key. */
  readonly hotkey?: string;
  /** A line under the name on what the control acts on, for a control whose name can't say it alone. */
  readonly hint?: string;
  readonly children: ReactElement;
  /** Kept shut: while the menu its child opens is open, so the tooltip doesn't sit over the menu's first items. */
  readonly disabled?: boolean;
};

/**
 * `name <Kbd>` over its child: what it is, and the key of the action `hotkey` names, read from the hotkey registry so
 * the hint follows the binding. Only an explicit `hotkey` is looked up: a label's copy never picks up a key by chance.
 */
export function HotkeyTooltip({ name, hotkey, hint, children, disabled = false }: HotkeyTooltipProps) {
  const label = <HotkeyTooltipLabel name={name} hotkey={hotkey} hint={hint} />;
  return <Tooltip label={label} openDelay={400} withinPortal disabled={disabled}>{children}</Tooltip>;
}
