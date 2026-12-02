import { Box, Button, Group, Menu, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { createLink, useNavigate } from '@tanstack/react-router';
import { ChevronDown, ExternalLink } from 'lucide-react';
import type { AnchorHTMLAttributes, ReactNode, Ref } from 'react';
import { parseProjectRef } from '#lib/platform/project/models/project-ref.ts';
import { CheckoutGlyph } from '#web/shared/ui/checkout-tag.tsx';
import { Readout } from '#web/shared/ui/readout.tsx';
import { shadows } from '#web/shared/ui/shadows.ts';
import { colors, radius, spacing } from '#web/shared/ui/theme.stylex.ts';
import type { ProjectWorktree } from '../controllers/workspace-worktrees.ts';
import { worktreeChangeWordsOf } from './worktree-change-status.tsx';

const styles = stylex.create({
  switcher: {
    display: 'inline-flex', height: '26px', alignSelf: 'center', borderWidth: '1px', borderStyle: 'solid', borderColor: colors.line,
    borderRadius: radius.control, overflow: 'hidden',
  },
  entry: {
    display: 'inline-flex', alignItems: 'center', gap: '6px', paddingInline: '10px', whiteSpace: 'nowrap', textDecoration: 'none',
    color: { default: colors.dim, ':hover': colors.cream },
    borderInlineEndWidth: { default: '1px', ':last-child': 0 }, borderInlineEndStyle: 'solid', borderInlineEndColor: colors.line,
    outlineColor: colors.cream, outlineStyle: 'solid', outlineOffset: '-1px', outlineWidth: { default: 0, ':focus-visible': '1px' },
  },
  // Raised with the cream underline, the studio's mark for the place you're in.
  current: { backgroundColor: colors.raised, color: colors.cream },
  news: { color: colors.accent, fontWeight: 600 },
  band: {
    display: 'flex', alignItems: 'center', gap: spacing.inset, flexShrink: 0, paddingInline: spacing.row, paddingBlock: '10px',
    backgroundColor: colors.panel, borderBlockWidth: '1px', borderBlockStyle: 'solid', borderBlockColor: colors.line,
  },
  who: { display: 'inline-flex', alignItems: 'center', gap: spacing.gap, fontWeight: 600, whiteSpace: 'nowrap', color: colors.cream },
  what: { color: colors.dim, minWidth: 0 },
  // The one clause the reviewer acts on: what they touch stays.
  kept: { color: colors.cream },
  act: { marginInlineStart: 'auto', flexShrink: 0 },
});

function SwitcherAnchor({ current, children, ref, ...anchor }: AnchorHTMLAttributes<HTMLAnchorElement> & { readonly current: boolean; readonly ref?: Ref<HTMLAnchorElement>; readonly children: ReactNode }) {
  return (
    <Text component="a" size="sm" ref={ref} {...anchor} aria-current={current ? 'page' : undefined} {...stylex.props(styles.entry, current && styles.current, current && shadows.currentUnderline)}>
      {children}
    </Text>
  );
}

const SwitcherLink = createLink(SwitcherAnchor);

type ProjectWorktreeSwitcherProps = {
  /** The page's ref: main's folder, or a worktree's. */
  readonly at: string;
  /** Main's project, absent while only worktrees hold it. */
  readonly main: string | null;
  readonly worktrees: readonly ProjectWorktree[];
};

/** Worktrees named in the switcher itself; the rest wait in its `N more` menu, so the title row keeps its tools. */
const SWITCHER_WORKTREES_SHOWN = 2;

const worktreeNewsOf = ({ activity }: ProjectWorktree) => (activity.files.length > 0 ? worktreeChangeWordsOf(activity.files, activity.onlyHere) : null);

/**
 * Main, then the worktree you're on and the next few by label, each with what it holds that main doesn't; the one
 * you're on is lit. Any more are one menu away.
 */
export function ProjectWorktreeSwitcher({ at, main, worktrees }: ProjectWorktreeSwitcherProps) {
  const navigate = useNavigate();
  const here = worktrees.filter((w) => w.ref === at), others = worktrees.filter((w) => w.ref !== at);
  const named = [...here, ...others].slice(0, Math.max(SWITCHER_WORKTREES_SHOWN, here.length));
  const more = others.filter((w) => !named.includes(w));
  return (
    <Box component="nav" aria-label="Worktrees" {...stylex.props(styles.switcher)}>
      {main !== null && <SwitcherLink to="/projects/$project" params={{ project: main }} current={at === main}>Main</SwitcherLink>}
      {named.map((worktree) => (
        <SwitcherLink key={worktree.ref} to="/projects/$project" params={{ project: worktree.ref }} current={at === worktree.ref}>
          <CheckoutGlyph />{worktree.label}
          {worktreeNewsOf(worktree) !== null && <Text component="span" inherit {...stylex.props(styles.news)}>{worktreeNewsOf(worktree)}</Text>}
        </SwitcherLink>
      ))}
      {more.length > 0 && (
        <Menu position="bottom-end">
          <Menu.Target>
            <UnstyledButton {...stylex.props(styles.entry)}><Text component="span" size="sm" inherit>{more.length} more</Text><ChevronDown size={12} /></UnstyledButton>
          </Menu.Target>
          <Menu.Dropdown>
            {more.map((worktree) => (
              <Menu.Item key={worktree.ref} leftSection={<CheckoutGlyph />} rightSection={<Text component="span" size="sm" {...stylex.props(styles.news)}>{worktreeNewsOf(worktree)}</Text>}
                onClick={() => void navigate({ to: '/projects/$project', params: { project: worktree.ref } })}>
                {worktree.label}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      )}
    </Box>
  );
}

type ProjectWorktreeBandProps = { readonly at: string; readonly branch: string | null };

/**
 * Under a worktree's title, what it is in words, so nobody takes its renders for main's, and the way to its own
 * studio: the plan and live previews run that branch's code, which this server doesn't.
 */
export function ProjectWorktreeBand({ at, branch }: ProjectWorktreeBandProps) {
  const { checkout: label } = parseProjectRef(at);
  if (label === null) return null;
  return (
    <Group wrap="nowrap" {...stylex.props(styles.band)}>
      <Text component="span" size="md" {...stylex.props(styles.who)}><CheckoutGlyph size={14} />{label}</Text>
      <Text component="span" size="md" {...stylex.props(styles.what)}>
        A worktree{branch !== null && <> on branch <Readout>{branch}</Readout></>}.{' '}
        <Text component="span" inherit {...stylex.props(styles.kept)}>Files you comment on or approve are kept in main;</Text> the rest go when the worktree does.
      </Text>
      <Button component="a" href={`/projects/${encodeURIComponent(at)}/plan`} target="_blank" rel="noreferrer" rightSection={<ExternalLink size={12} />} {...stylex.props(styles.act)}>
        Plan and preview in {label}'s studio
      </Button>
    </Group>
  );
}
