import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runFixtureGit } from '#lib/platform/git/engine/fixture-git.ts';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import type { WorkspaceCheckout } from '#lib/platform/project/engine/workspace-checkouts.ts';
import { scanWorkspaceActivity } from './checkout-activity.ts';

const checkoutAt = (root: string, id: string): WorkspaceCheckout => ({
  id, branch: id === 'main' ? 'refs/heads/main' : `refs/heads/tk/${id}`, root, projectsDir: join(root, 'projects'), isMain: id === 'main',
});

function put(root: string, path: string, bytes: string) {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), bytes);
}

function commitAll(root: string) {
  runFixtureGit(root, ['add', '-A']);
  runFixtureGit(root, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'c']);
}

test("a worktree's own files count: its branch's changes, and renders main lacks or holds other bytes of", () => withStudioTemp('checkout-activity', (dir) => {
  const main = join(dir, 'main'), wt = join(dir, 'vid-1');
  mkdirSync(main);
  runFixtureGit(main, ['init', '-q', '-b', 'main']);
  put(main, '.gitignore', 'projects/*/out/\n');
  put(main, 'projects/a/assets/plate.png', 'v1');
  put(main, 'projects/a/assets/logo.png', 'v1');
  commitAll(main);
  runFixtureGit(main, ['worktree', 'add', '-q', '-b', 'tk/vid-1', wt]);
  // Main moves on after the fork; the branch changes another file.
  put(main, 'projects/a/assets/plate.png', 'v2 on main');
  commitAll(main);
  put(wt, 'projects/a/assets/logo.png', 'v2 on the branch');
  // Renders: a seeded-alike copy, a redone one, a fresh one, and a project main lacks.
  put(main, 'projects/a/out/seeded.png', 'same');
  put(wt, 'projects/a/out/seeded.png', 'same');
  put(main, 'projects/a/out/redone.png', 'old');
  put(wt, 'projects/a/out/redone.png', 'new bytes');
  put(wt, 'projects/a/out/fresh.png', 'fresh');
  put(wt, 'projects/new-one/out/y.png', 'y');

  const { checkouts } = scanWorkspaceActivity([checkoutAt(main, 'main'), checkoutAt(wt, 'vid-1')], new Date(0));
  const byProject = Object.fromEntries(checkouts[0].projects.map((p) => [p.project, { onlyHere: p.onlyHere, files: p.files.map((f) => `${f.path} ${f.change}`).toSorted() }]));
  assert.deepEqual(byProject, {
    a: { onlyHere: false, files: ['assets/logo.png changed', 'out/fresh.png new', 'out/redone.png changed'] },
    'new-one': { onlyHere: true, files: ['out/y.png new'] },
  });
}));
