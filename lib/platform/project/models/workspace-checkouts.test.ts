import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseGitWorktreeList, workspaceCheckoutsOf } from './workspace-checkouts.ts';

const record = (...lines: string[]) => `${lines.join('\0')}\0\0`;
const LIST = [
  record('worktree /studio/work', 'HEAD aaa', 'branch refs/heads/main'),
  record('worktree /cache/frozen/render/studio/work', 'HEAD bbb', 'detached'),
  record('worktree /wt/vid-257/work', 'HEAD ccc', 'branch refs/heads/tk/vid-257'),
  record('worktree /wt/vid-262/work', 'HEAD ddd', 'branch refs/heads/tk/vid-262', 'prunable gitdir file points to non-existent location'),
  record('worktree /wt/p13/work', 'HEAD eee', 'branch refs/heads/tk/p.vid-13-shutter'),
  record('worktree /studio/.agent_cache/worktrees/codex/work', 'HEAD fff', 'branch refs/heads/codex/charcoal'),
].join('');

test('main and live tk worktrees are listed, each named by its branch and labelled with its ticket', () => {
  const checkouts = workspaceCheckoutsOf(parseGitWorktreeList(LIST), '/studio/work', (p) => p);
  assert.deepEqual(checkouts.map(({ id, ticket, root }) => ({ id, ticket, root })), [
    { id: 'main', ticket: null, root: '/studio/work' },
    { id: 'p.vid-13-shutter', ticket: 'p.vid-13', root: '/wt/p13/work' },
    { id: 'vid-257', ticket: 'vid-257', root: '/wt/vid-257/work' },
  ]);
});

test("the studio's own checkout is listed even on a branch no other rule lists", () => {
  const checkouts = workspaceCheckoutsOf(parseGitWorktreeList(LIST), '/link/work', (p) => (p === '/link/work' ? '/studio/.agent_cache/worktrees/codex/work' : p));
  assert.deepEqual(checkouts.at(-1), {
    id: 'home', ticket: null, branch: 'refs/heads/codex/charcoal', root: '/studio/.agent_cache/worktrees/codex/work',
    projectsDir: '/studio/.agent_cache/worktrees/codex/work/projects', isMain: false,
  });
});
