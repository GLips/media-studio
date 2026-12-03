import * as stylex from '@stylexjs/stylex';
import { GitBranch } from 'lucide-react';
import { colors, radius, spacing } from './theme.stylex.ts';

const styles = stylex.create({
  tag: {
    display: 'inline-flex', alignItems: 'center', gap: spacing.tight, paddingInline: '6px', borderRadius: radius.control,
    backgroundColor: colors.raised, color: colors.cream, fontWeight: 600, whiteSpace: 'nowrap', verticalAlign: 'baseline',
  },
  bare: { display: 'inline-flex', alignItems: 'center', gap: '3px', color: colors.dim, whiteSpace: 'nowrap' },
});

/** The branch glyph that marks an agent's worktree everywhere in the studio, at the size beside chrome type. */
export const CheckoutGlyph = ({ size = 12 }: { readonly size?: number }) => <GitBranch size={size} aria-hidden />;

/**
 * A worktree named by its branch label (`vid-257`): `chip` on the raised tone where it says which worktree a page
 * shows (a crumb), `bare` and dim where it's a fact beside a name (a sidebar row).
 */
export function CheckoutTag({ label, look = 'chip' }: { readonly label: string; readonly look?: 'chip' | 'bare' }) {
  return (
    <span {...stylex.props(look === 'chip' ? styles.tag : styles.bare)}>
      <CheckoutGlyph size={look === 'chip' ? 11 : 12} />
      {label}
    </span>
  );
}
