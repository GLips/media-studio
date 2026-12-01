import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { hostPlaceholder } from './host-placeholder.ts';

await import('./tsx-test-hooks.ts');

/** What the scene below exports. */
type HostScene = { readonly label: string; readonly scene: { readonly component: unknown; readonly button: unknown } };

test('a video\'s `@host/…` imports load in Node as an inert placeholder, used as they load', () => withStudioTemp('host-imports', async (dir) => {
  const file = join(dir, 'scene.tsx');
  writeFileSync(file, [
    "import Card, { theme, Button as HostButton } from '@host/apps/web/src/card.tsx';",
    "import * as icons from '@host/apps/web/src/icons.ts';",
    "import '@host/apps/web/src/card.css';",
    'const palette = theme.create({ dark: true }).palette;',
    'export const label = `card ${palette.primary}`;',
    'export const scene = { component: Card, button: HostButton, icon: new icons.Star() };',
  ].join('\n'));
  // SAFETY: the module written above exports these.
  const loaded = await import(pathToFileURL(file).href) as HostScene;
  assert.equal(loaded.label, 'card ');
  assert.equal(loaded.scene.component, hostPlaceholder);
  assert.equal(loaded.scene.button, hostPlaceholder);
}));
