// A resident drawings pool stays warm across a scene's edit, and goes stale on its painting's, a module the painting
// imports, or the studio's code: what its workers loaded, read as render-drawings-watch.ts reads it.
import assert from 'node:assert/strict';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { renderDrawingsFilesChangedSince, renderDrawingsFilesListed, renderDrawingsWatchedFiles } from './render-drawings-watch.ts';

const file = (path: string) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, '');
  return path;
};
const url = (path: string) => pathToFileURL(path).href;

test('a pool goes stale on what its paintings import and the studio, not on a scene', () => withStudioTemp('drawings-watch', (root) => {
  const project = join(root, 'work', 'projects', 'p');
  const video = file(join(project, 'video.tsx')), scene = file(join(project, 'scenes', 'a.tsx')), painting = file(join(project, 'scenes', 'a', 'sky.painting.ts'));
  const palette = file(join(project, 'scenes', 'a', 'palette.ts')), studio = file(join(root, 'lib', 'paint', 'x.ts')), installed = file(join(root, 'node_modules', 'y', 'index.js'));
  file(join(root, 'package-lock.json'));
  const watched = renderDrawingsWatchedFiles({
    imports: [[url(video), url(scene)], [url(scene), url(painting)], [url(painting), url(palette)], [url(painting), url(studio)], [url(studio), url(installed)]],
    paintings: [url(painting)], preloaded: [],
  }, root);
  assert.deepEqual(watched, [join(root, 'lib', 'paint', 'x.ts'), join(root, 'package-lock.json'), palette, painting].toSorted());

  const loaded = Date.now() - 60_000, later = new Date(loaded + 30_000);
  for (const path of [video, scene, painting, palette, studio, installed]) utimesSync(path, new Date(loaded - 30_000), new Date(loaded - 30_000));
  utimesSync(join(root, 'package-lock.json'), new Date(loaded - 30_000), new Date(loaded - 30_000));
  utimesSync(scene, later, later);
  assert.equal(renderDrawingsFilesChangedSince(watched, loaded), false, 'a scene edited keeps it warm');
  utimesSync(palette, later, later);
  assert.equal(renderDrawingsFilesChangedSince(watched, loaded), true, 'a module its painting imports edited makes it stale');
  const kit = file(join(root, 'work', 'paint-kits', 'oil', 'paint-kit.ts'));
  assert.deepEqual(renderDrawingsFilesListed(project, join(root, 'work', 'paint-kits')), [painting, kit].toSorted());
}));
