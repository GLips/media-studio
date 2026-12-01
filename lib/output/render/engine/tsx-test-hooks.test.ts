import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

await import('./tsx-test-hooks.ts');

test('a video\'s `@host/…` imports load in Node as an inert placeholder, used as they load', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'host-imports-'));
  try {
    const file = join(dir, 'scene.tsx');
    writeFileSync(file, [
      "import Card, { theme, Button as HostButton } from '@host/apps/web/src/card.tsx';",
      "import * as icons from '@host/apps/web/src/icons.ts';",
      'const palette = theme.create({ dark: true }).palette;',
      'export const label = `card ${palette.primary}`;',
      'export const scene = { component: Card, button: HostButton, icon: new icons.Star() };',
    ].join('\n'));
    const loaded = await import(pathToFileURL(file).href) as { label: string; scene: Record<string, unknown> };
    assert.equal(loaded.label, 'card ');
    assert.equal(typeof loaded.scene.component, 'function');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
