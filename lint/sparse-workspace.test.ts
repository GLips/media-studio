import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { isolatedGitEnv, runFixtureGit } from '#lib/platform/git/engine/fixture-git.ts';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { listSnapshotPaths, uncheckedProjectsOfSnapshot } from './candidate-snapshot.ts';

test('a project a sparse work/ has not fetched is left unchecked, read from the index or from disk', () => {
  withStudioTemp('sparse-workspace', (root) => {
    runFixtureGit(root, ['init', '-q']);
    for (const name of ['fetched', 'elsewhere']) {
      mkdirSync(join(root, 'projects', name), { recursive: true });
      writeFileSync(join(root, 'projects', name, 'project.ts'), '');
    }
    writeFileSync(join(root, 'shared.ts'), '');
    runFixtureGit(root, ['add', '.']);
    runFixtureGit(root, ['sparse-checkout', 'set', '--no-cone', '/*', '!/projects/*/', '/projects/fetched/']);
    for (const kind of ['index', 'worktree'] as const) {
      const repo = { root, mount: 'work', snapshot: { kind }, gitEnv: isolatedGitEnv() };
      assert.deepEqual(listSnapshotPaths(repo), ['projects/fetched/project.ts', 'shared.ts']);
      assert.deepEqual([...uncheckedProjectsOfSnapshot(repo)], ['elsewhere']);
    }
  });
});
