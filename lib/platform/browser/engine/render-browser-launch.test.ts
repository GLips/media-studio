import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { openRenderBrowser } from './render-browser-launch.ts';

const RENDER_BROWSER = join(import.meta.dirname, 'render-browser.ts'), LAUNCH = join(import.meta.dirname, 'render-browser-launch.ts');

/** Whether any process is left in group `group`: signal 0 to a group reaches nothing once its last member is gone. */
function processGroupAlive(group: number): boolean {
  try {
    process.kill(-group, 0);
    return true;
  } catch (error) {
    // SAFETY: process.kill throws ErrnoExceptions.
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** Whether group `group` empties within `ms`, polled. */
async function processGroupEnds(group: number, ms: number): Promise<boolean> {
  if (!processGroupAlive(group)) return true;
  if (ms <= 0) return false;
  await sleep(100);
  return processGroupEnds(group, ms - 100);
}

/**
 * The browser group of a child running `script`, which prints its browser's pid and holds it open, SIGKILLed once it
 * has: Remotion's own exit handlers never run, as when a timeout or a stopped agent kills a render.
 */
async function killedHoldingBrowser(script: string): Promise<number> {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import { renderBrowserPid } from ${JSON.stringify(LAUNCH)};\n${script}`], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [chunk] = await once(child.stdout, 'data') as [Buffer];
  const group = Number(chunk.toString().trim());
  assert.equal(processGroupAlive(group), true);
  child.kill('SIGKILL');
  await once(child, 'exit');
  return group;
}

test('a render SIGKILLed inside its render browser leaves no browser process running', async () => {
  const group = await killedHoldingBrowser(`
    import { inRenderBrowser } from ${JSON.stringify(RENDER_BROWSER)};
    await inRenderBrowser(async (browser) => {
      console.log(await renderBrowserPid(browser));
      await new Promise(() => {});
    }, { device: 'cpu' });
  `);
  assert.equal(await processGroupEnds(group, 10_000), true, `the browser's process group ${group} outlived its render`);
});

test('the first render browser a process opens kills a Remotion browser an earlier process orphaned', { skip: process.platform !== 'darwin' }, async () => {
  // Opened by Remotion itself, untethered, as renderFrames opens a replacement for a browser whose page crashed.
  const orphan = await killedHoldingBrowser(`
    import { openBrowser } from '@remotion/renderer';
    console.log(await renderBrowserPid(await openBrowser('chrome', { chromeMode: 'headless-shell' })));
  `);
  await (await openRenderBrowser('cpu')).close({ silent: true });
  assert.equal(await processGroupEnds(orphan, 5000), true, `the orphaned browser's process group ${orphan} survived the sweep`);
});
