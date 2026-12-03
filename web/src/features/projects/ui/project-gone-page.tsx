import { Box, Button, Text, Title } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { createLink } from '@tanstack/react-router';
import { Film } from 'lucide-react';
import { StudioShell } from '#web/shared/ui/studio-shell.tsx';
import { RouteFailureCrumbs } from '#web/shared/ui/route-failure-crumbs.tsx';
import { Readout } from '#web/shared/ui/readout.tsx';
import { colors, radius, spacing } from '#web/shared/ui/theme.stylex.ts';
import type { ProjectStanding } from '../controllers/project-standing.ts';
import { ProjectAge } from './project-age.tsx';
import { ProjectRow, projectListStyles } from './project-row.tsx';
import { ProjectThumbnail } from './project-thumbnail.tsx';

const styles = stylex.create({
  page: { overflowY: 'auto', height: '100%' },
  inner: { maxWidth: '760px', paddingInline: spacing.row, paddingBlock: `calc(${spacing.row} * 2)` },
  title: { fontWeight: 700, color: colors.cream, margin: 0 },
  lede: { color: colors.dim, maxWidth: '620px', marginBlockStart: spacing.gap },
  // The file the link named: the one fact the reader came with, set apart.
  named: { color: colors.cream },
  path: {
    display: 'inline-block', marginBlockStart: spacing.inset, paddingInline: spacing.gap, paddingBlock: '3px',
    backgroundColor: colors.panel, borderWidth: '1px', borderStyle: 'solid', borderColor: colors.line, borderRadius: radius.control,
  },
  kept: { marginBlockStart: `calc(${spacing.row} + ${spacing.gap})` },
  keptHead: { fontWeight: 600, color: colors.cream, margin: 0 },
  keptCount: { color: colors.dim, fontWeight: 400, marginInlineStart: spacing.gap },
  // The kept list's own rows sit flush with the heading above, not inset as a page's list is.
  list: { paddingInline: 0, paddingBlockEnd: 0 },
  keptWord: { color: colors.pass, fontWeight: 600 },
  actions: { marginBlockStart: spacing.row },
});

const ButtonLink = createLink(Button);

const fileNameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** Why the link found nothing, in the reader's terms: what went, and whether main has any of it. */
function goneLedeOf({ path, keptFiles }: Extract<ProjectStanding, { state: 'gone' }>) {
  if (path !== null) {
    return (
      <>It was removed, and <Text component="span" inherit {...stylex.props(styles.named)}>{fileNameOf(path)}</Text> went with it:
        nobody commented on or approved it, so main didn't keep it. The code that made it may have landed; rendering again would make it afresh.</>
    );
  }
  return keptFiles.length > 0
    ? <>It was removed. Main kept the files from it that you commented on or approved; they're below.</>
    : <>It was removed, and main kept none of its files: nobody commented on or approved any.</>;
}

/**
 * A link into an agent's worktree once the worktree is gone: says so plainly, without alarm (a worktree goes once its
 * work lands), and shows what main kept of it. Never main's file of the same path, which would be other bytes.
 */
export function ProjectGonePage({ standing }: { readonly standing: Extract<ProjectStanding, { state: 'gone' }> }) {
  const { label, project, mainHolds, path, keptFiles, readAt } = standing;
  const now = Date.parse(readAt);
  return (
    <StudioShell start={<RouteFailureCrumbs />}>
      <Box {...stylex.props(styles.page)}>
        <Box {...stylex.props(styles.inner)}>
          <Title order={2} size="xl" {...stylex.props(styles.title)}>{label}'s worktree is gone</Title>
          <Text size="md" {...stylex.props(styles.lede)}>{goneLedeOf(standing)}</Text>
          {path !== null && <Box {...stylex.props(styles.path)}><Readout>{path}</Readout></Box>}
          {keptFiles.length > 0 && (
            <Box {...stylex.props(styles.kept)}>
              <Title order={3} size="md" {...stylex.props(styles.keptHead)}>Kept from {label}<Text component="span" inherit {...stylex.props(styles.keptCount)}>{keptFiles.length}</Text></Title>
              <Box {...stylex.props(projectListStyles.list, styles.list)}>
                {keptFiles.map((file) => (
                  <ProjectRow
                    key={file.path}
                    target={{ project, on: 'file', path: file.path }}
                    thumbnail={file.still ? <ProjectThumbnail project={project} thumbnail={{ kind: 'still', path: file.path }} /> : <ProjectThumbnail glyph={<Film size={14} />} />}
                    title={file.original}
                    status={<Text component="span" size="sm" {...stylex.props(styles.keptWord)}>kept</Text>}
                    end={<ProjectAge now={now} at={file.keptAt} what="kept" />}
                  />
                ))}
              </Box>
            </Box>
          )}
          <Box {...stylex.props(styles.actions)}>
            {mainHolds
              ? <ButtonLink to="/projects/$project" params={{ project }}>Open {project}</ButtonLink>
              : <ButtonLink to="/">Back to Awaiting you</ButtonLink>}
          </Box>
        </Box>
      </Box>
    </StudioShell>
  );
}
