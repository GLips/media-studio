import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseGitWorktreeList, workspaceCheckoutsOf } from './workspace-checkouts.ts';

const record = (...lines: string[]) => `${lines.join('\0')}\0\0`;
const LIST = [
  record('worktree /studio/work', 'HEAD aaa', 'branch refs/heads/main'),
  record('worktree /home/.cache/media-studio/frozen/o/e/w/render/studio/work', 'HEAD bbb', 'detached'),
  record('worktree /wt/vid-257/work', 'HEAD ccc', 'branch refs/heads/tk/vid-257'),
  record('worktree /wt/vid-262/work', 'HEAD ddd', 'branch refs/heads/tk/vid-262', 'prunable gitdir file points to non-existent location'),
  record('worktree /studio/.agent_cache/worktrees/codex/work', 'HEAD fff', 'branch refs/heads/codex/model-charcoal'),
  record('worktree /studio/.agent_cache/worktrees/codex-glass-sheet/work', 'HEAD ggg', 'detached'),
  record('worktree /other/vid-257/work', 'HEAD hhh', 'branch refs/heads/vid-257'),
].join('');

test('every live worktree is listed by its label, but the frozen-render caches and prunable ones', () => {
  const checkouts = workspaceCheckoutsOf(parseGitWorktreeList(LIST), '/home/.cache/media-studio/frozen');
  assert.deepEqual(checkouts.map(({ id, root }) => [id, root]), [
    ['main', '/studio/work'],
    ['codex-glass-sheet', '/studio/.agent_cache/worktrees/codex-glass-sheet/work'],
    ['codex/model-charcoal', '/studio/.agent_cache/worktrees/codex/work'],
    ['vid-257', '/other/vid-257/work'],
    ['vid-257-2', '/wt/vid-257/work'],
  ]);
});
