import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planWorkspaceProjectSeed, planWorkspaceSeed } from './workspace-seed-plan.ts';

const holds = (...paths: string[]) => (path: string) => paths.includes(path);

test('a new worktree gets clones of what its projects import, beside the folders it holds', () => {
  const plan = planWorkspaceSeed(
    ['projects/a/captures/', 'projects/a/music/', 'paint-kits/gouache/brushes/', 'generated/', 'library.local.json', 'projects/untracked/captures/'],
    holds('projects', 'projects/a', 'paint-kits', 'paint-kits/gouache'), true);
  assert.deepEqual(plan.clone, ['generated', 'library.local.json', 'paint-kits/gouache/brushes', 'projects/a/captures', 'projects/a/music']);
  assert.deepEqual(plan.skipped, [{ path: 'projects/untracked/captures', reason: 'its folder isn\'t in this checkout' }]);
});

test('render outputs and tool caches stay behind, and a cloned folder carries what git listed inside it', () => {
  const plan = planWorkspaceSeed(
    ['projects/a/out/', 'projects/a/tool/.venv/', 'projects/a/tool/.venv/bin/', 'paint-kits/photoshop/', 'paint-kits/photoshop/brushes/', '.DS_Store'],
    holds('projects', 'projects/a', 'projects/a/tool', 'paint-kits'), true);
  assert.deepEqual(plan.clone, ['paint-kits/photoshop']);
  assert.deepEqual(plan.skipped.map(({ path }) => path), ['.DS_Store', 'projects/a/out', 'projects/a/tool/.venv']);
});

test('a path the worktree already has is kept as it is', () => {
  const plan = planWorkspaceSeed(['projects/a/generated/'], holds('projects', 'projects/a', 'projects/a/generated'), true);
  assert.deepEqual(plan, { clone: [], skipped: [{ path: 'projects/a/generated', reason: 'already there' }] });
});

test("a sparse worktree's library media waits for a fetched project, which brings its own made files and its items' media", () => {
  const ignored = ['library/media/', 'projects/a/captures/', 'projects/a/out/', 'projects/b/music/'];
  const seed = planWorkspaceSeed(ignored, holds('projects', 'library'), true);
  assert.deepEqual(seed.clone, []);
  assert.deepEqual(seed.skipped.map(({ path }) => path), ['library/media', 'projects/a/captures', 'projects/a/out', 'projects/b/music']);
  assert.deepEqual(planWorkspaceSeed(ignored, holds('projects', 'library'), false).clone, ['library/media']);
  const fetch = planWorkspaceProjectSeed(ignored, 'a', ['used', 'offline'], (path) => path !== 'library/media/offline', holds('projects', 'projects/a', 'library'));
  assert.deepEqual(fetch.clone, ['library/media/used', 'projects/a/captures']);
});
