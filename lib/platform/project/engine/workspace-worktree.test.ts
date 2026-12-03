import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runFixtureGit } from '#lib/platform/git/engine/fixture-git.ts';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { addSparseWorkspaceWorktree, fetchWorkspaceProject } from './workspace-worktree.ts';

const write = (file: string, text = '') => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

const commitAll = (repo: string) => {
  runFixtureGit(repo, ['add', '.']);
  runFixtureGit(repo, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'fixture']);
};

test("a studio worktree's work/ holds no project until one is fetched, with its made files and its library media", () => {
  withStudioTemp('workspace-worktree', (temp) => {
    const studio = join(temp, 'studio'), work = join(studio, 'work');
    write(join(studio, 'README.md'));
    runFixtureGit(studio, ['init', '-q', '-b', 'main']);
    commitAll(studio);
    write(join(work, '.gitignore'), 'projects/*/captures/\npaint-kits/*/brushes\nlibrary/media/\n');
    write(join(work, 'paint-kits/gouache/paint-kit.ts'));
    write(join(work, 'projects/clip/scene.ts'), "import item from '#library/take-1/item.json' with { type: 'json' };\n");
    write(join(work, 'projects/other/scene.ts'));
    for (const id of ['take-1', 'take-2']) write(join(work, 'library/items', id, 'item.json'), '{}');
    runFixtureGit(work, ['init', '-q', '-b', 'main']);
    commitAll(work);
    write(join(work, 'paint-kits/gouache/brushes/pack/current'), 'g1');
    write(join(work, 'projects/clip/captures/home.png'));
    write(join(work, 'projects/other/captures/home.png'));
    for (const id of ['take-1', 'take-2']) write(join(work, 'library/media', id, 'take.mov'));
    const linked = join(temp, 'linked');
    runFixtureGit(studio, ['worktree', 'add', '-q', '-b', 'session', linked, 'main']);

    addSparseWorkspaceWorktree(linked);
    const here = join(linked, 'work');
    assert.ok(existsSync(join(here, 'paint-kits/gouache/brushes/pack/current')));
    assert.deepEqual(existsSync(join(here, 'projects')) ? readdirSync(join(here, 'projects')) : [], []);
    assert.equal(existsSync(join(here, 'library/media')), false);

    fetchWorkspaceProject(here, 'clip', (source) => (source.includes('#library/take-1/') ? ['take-1'] : []));
    assert.deepEqual(readdirSync(join(here, 'projects')), ['clip']);
    assert.ok(existsSync(join(here, 'projects/clip/captures/home.png')));
    assert.deepEqual(readdirSync(join(here, 'library/media')), ['take-1']);
    assert.equal(runFixtureGit(here, ['status', '--porcelain']), '');
  });
});
