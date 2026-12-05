import { Box, Code, Text } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useStudioHotkeys } from '#web/shared/ui/studio-keymap.ts';
import { ChevronUp, Ellipsis } from 'lucide-react';
import { useRef, useState } from 'react';
import { AnchorLink } from '#web/shared/ui/anchor-link.tsx';
import { HotkeyTooltip } from '#web/shared/ui/hotkey-tooltip.tsx';
import { FadeScroll } from '#web/shared/ui/fade-scroll.tsx';
import { StudioPageTitle } from '#web/shared/ui/studio-page-title.tsx';
import { StudioShell } from '#web/shared/ui/studio-shell.tsx';
import { colors, spacing } from '#web/shared/ui/theme.stylex.ts';
import { projectDateSplitOf } from './project-name.tsx';
import { ProjectPlace, projectPlaceKeyOf } from './project-place.tsx';
import { projectListStyles, ProjectRowButton } from './project-row.tsx';
import { ProjectRowGroupLabel } from './project-row-group-label.tsx';
import { ProjectThumbnail } from './project-thumbnail.tsx';
import { STUDIO_PROJECT_FILTER_ID } from './studio-sidebar-layout.tsx';
import { useProjectsAwaiting, type ProjectAwaiting } from './use-projects-awaiting.ts';
import { useProjectRowHotkeys } from './use-project-row-hotkeys.ts';
import { WorktreeAwaitingRow } from './worktree-awaiting-row.tsx';
import { useWorktreesAwaiting, type WorktreeAwaiting } from '../controllers/workspace-worktrees.ts';

const styles = stylex.create({
  quiet: { paddingInline: spacing.gap, paddingBlock: spacing.gap, color: colors.dim },
  project: { color: 'inherit', fontWeight: 'inherit' },
});

/** A project's awaiting rows shown before the rest fold into `N more`, so one busy project can't fill the first screen. */
const AWAITING_ROWS_PER_PROJECT = 3;

/**
 * A project's run in Awaiting you: main's (null for a project only agents' worktrees hold so far) and its worktrees'
 * that hold files you haven't opened.
 */
type AwaitingProjectRun = { project: string; main: ProjectAwaiting | null; worktrees: WorktreeAwaiting[] };

/** How many things wait in a run: main's count, and one per worktree row, as 44 new stills are one thing to look at. */
const awaitingRunCountOf = ({ main, worktrees }: AwaitingProjectRun) => (main?.waiting ?? 0) + worktrees.length;

/** When a project's worktrees last made something you haven't opened. */
const worktreesNewestOf = (run: readonly WorktreeAwaiting[]) => run.reduce((at, w) => (w.unopened[0].modified > at ? w.unopened[0].modified : at), '');

/**
 * Main's projects with something waiting, the most recently active first, each with its worktrees' rows; then the
 * projects only worktrees have news of, the newest first.
 */
function awaitingProjectRunsOf(projects: readonly ProjectAwaiting[], worktrees: ReadonlyMap<string, WorktreeAwaiting[]>): AwaitingProjectRun[] {
  const inMain = new Set(projects.map(({ summary }) => summary.project));
  return [
    ...projects.flatMap((main) => {
      const own = worktrees.get(main.summary.project) ?? [];
      return main.rows.length > 0 || own.length > 0 ? [{ project: main.summary.project, main, worktrees: own }] : [];
    }),
    ...[...worktrees].filter(([project]) => !inMain.has(project))
      .toSorted(([, a], [, b]) => worktreesNewestOf(b).localeCompare(worktreesNewestOf(a)))
      .map(([project, own]) => ({ project, main: null, worktrees: own })),
  ];
}

/**
 * A project's run in "Awaiting you": its name (to its page), its worktrees' rows, then its first few rows of its own,
 * the rest folded into one row that opens them in place and folds them again.
 */
function AwaitingProjectRows({ run, now }: { readonly run: AwaitingProjectRun; readonly now: number }) {
  const { project, main, worktrees } = run;
  // A project main doesn't hold yet opens in the first worktree that does.
  const ref = main === null ? worktrees[0].ref : project;
  const [expanded, setExpanded] = useState(false);
  const rows = [
    ...worktrees.map((worktree) => <WorktreeAwaitingRow key={worktree.ref} worktree={worktree} now={now} />),
    ...(main ? main.rows.map((row) => <ProjectPlace key={projectPlaceKeyOf(row)} summary={main.summary} row={row} now={now} />) : []),
  ];
  // One row more than the cap shows itself rather than a `1 more` row in its place.
  const folds = rows.length > AWAITING_ROWS_PER_PROJECT + 1;
  const shown = folds && !expanded ? rows.slice(0, AWAITING_ROWS_PER_PROJECT) : rows;
  return (
    <>
      <ProjectRowGroupLabel count={awaitingRunCountOf(run)}>
        {/* The date prefix is left to the tooltip: the sidebar already groups projects by month. */}
        <HotkeyTooltip name={project}>
          <AnchorLink to="/projects/$project" params={{ project: ref }} underline="hover" {...stylex.props(styles.project)}>{projectDateSplitOf(project).rest}</AnchorLink>
        </HotkeyTooltip>
      </ProjectRowGroupLabel>
      {shown}
      {folds && (
        <ProjectRowButton
          expanded={expanded} onToggle={() => setExpanded((was) => !was)}
          thumbnail={<ProjectThumbnail glyph={expanded ? <ChevronUp size={14} /> : <Ellipsis size={14} />} />}
          title={expanded ? 'Show fewer' : `${rows.length - AWAITING_ROWS_PER_PROJECT} more`}
        />
      )}
    </>
  );
}

/**
 * The index, beside the sidebar that lists every project: what waits on you across them all (a fix to verify, an
 * agent's question, a decision, a plan handed over or changed since signed off), by project, the most recently active
 * first. `/` filters the sidebar's projects.
 */
export function ProjectsDashboardPage() {
  const { projects, now } = useProjectsAwaiting();
  const listRef = useRef<HTMLDivElement>(null);
  useProjectRowHotkeys(listRef);
  useStudioHotkeys([
    { hotkey: '/', callback: () => document.getElementById(STUDIO_PROJECT_FILTER_ID)?.focus(), options: { meta: { group: 'dashboard', name: 'Filter projects' } } },
  ]);
  const awaiting = awaitingProjectRunsOf(projects, useWorktreesAwaiting());
  const waiting = awaiting.reduce((sum, run) => sum + awaitingRunCountOf(run), 0);
  return (
    <StudioShell>
      <StudioPageTitle count={waiting > 0 ? waiting : undefined}>Awaiting you</StudioPageTitle>
      <FadeScroll>
        <Box ref={listRef} {...stylex.props(projectListStyles.list, stylex.defaultMarker())}>
          {projects.length === 0 && <Text size="sm" {...stylex.props(projectListStyles.span, styles.quiet)}>No projects yet: <Code>studio new</Code></Text>}
          {projects.length > 0 && awaiting.length === 0 && <Text size="sm" {...stylex.props(projectListStyles.span, styles.quiet)}>Nothing waits on you.</Text>}
          {awaiting.map((run) => <AwaitingProjectRows key={run.project} run={run} now={now} />)}
        </Box>
      </FadeScroll>
    </StudioShell>
  );
}
