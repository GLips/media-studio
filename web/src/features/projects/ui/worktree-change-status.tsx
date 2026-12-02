import { Text } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { colors } from '#web/shared/ui/theme.stylex.ts';
import type { CheckoutActivityFile } from '../controllers/workspace-worktrees.ts';

const styles = stylex.create({
  // The accent `new` the rows already use for a file you haven't seen (ProjectRowStatus).
  status: { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: colors.accent, fontWeight: 600 },
});

/**
 * What a worktree holds that main doesn't, in one state: `new project` when main has no such project, else `7 new`,
 * `1 changed`, or both counts when it holds both kinds.
 */
export function worktreeChangeWordsOf(files: readonly CheckoutActivityFile[], onlyHere: boolean): string {
  if (onlyHere) return 'new project';
  const changed = files.filter((f) => f.change === 'changed').length, added = files.length - changed;
  return [added > 0 && `${added} new`, changed > 0 && `${changed} changed`].filter(Boolean).join(', ');
}

export function WorktreeChangeStatus({ words }: { readonly words: string }) {
  return <Text component="span" size="sm" {...stylex.props(styles.status)}>{words}</Text>;
}
