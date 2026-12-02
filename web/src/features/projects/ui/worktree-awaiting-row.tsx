import { AudioLines, Film } from 'lucide-react';
import { CheckoutTag } from '#web/shared/ui/checkout-tag.tsx';
import type { CheckoutActivityFile, WorktreeAwaiting } from '../controllers/workspace-worktrees.ts';
import { ProjectAge } from './project-age.tsx';
import { projectFileFolderOf } from './project-place.tsx';
import { ProjectRow } from './project-row.tsx';
import { ProjectThumbnail } from './project-thumbnail.tsx';
import { worktreeChangeWordsOf, WorktreeChangeStatus } from './worktree-change-status.tsx';

/** How many files a row names before the rest are `N more`. */
const NAMED_FILES = 3;

const fileNameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/**
 * What a worktree's row says it holds: its first few files by name, then where they are: their one folder, or the
 * newest's and how many others, so a row never fills with the same long folder three times.
 */
function worktreeFilesDetailOf(label: string, files: readonly CheckoutActivityFile[], onlyHere: boolean): string {
  const folders = [...new Set(files.map((f) => projectFileFolderOf(f.path)))];
  const named = files.slice(0, NAMED_FILES).map((f) => fileNameOf(f.path));
  const rest = files.length - named.length;
  const list = rest > 0 ? `${named.join(', ')} and ${rest} more` : named.join(', ');
  const [first = ''] = folders;
  const where = folders.length === 1 ? (first && ` in ${first}`) : ` in ${first || '/'} and ${folders.length - 1} other folder${folders.length === 2 ? '' : 's'}`;
  if (onlyHere) return `Only in ${label} so far: ${list}${where}`;
  if (files.length === 1 && files[0].change === 'changed') return `${files[0].path} differs from main's`;
  return `${list}${where}`;
}

type WorktreeAwaitingRowProps = { readonly worktree: WorktreeAwaiting; readonly now: number };

/**
 * A worktree's row in its project's run on Awaiting you: its label, what it holds that you haven't opened, which
 * files, and when the newest was made. Opening every one clears it, as with anything else that waits.
 */
export function WorktreeAwaitingRow({ worktree: { label, ref, activity, unopened: files }, now }: WorktreeAwaitingRowProps) {
  const [newest] = files;
  const thumbnail = newest.kind === 'still'
    ? <ProjectThumbnail project={ref} thumbnail={{ kind: 'still', path: newest.path }} />
    : <ProjectThumbnail glyph={newest.kind === 'audio' ? <AudioLines size={14} /> : <Film size={14} />} />;
  return (
    <ProjectRow
      target={{ project: ref, on: 'project' }}
      thumbnail={thumbnail}
      title={<CheckoutTag look="bare" label={label} />}
      status={<WorktreeChangeStatus words={worktreeChangeWordsOf(files, activity.onlyHere)} />}
      detail={worktreeFilesDetailOf(label, files, activity.onlyHere)}
      end={<ProjectAge now={now} at={newest.modified} what="made" />}
    />
  );
}

