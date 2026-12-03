import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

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

test('a render SIGKILLed mid-render leaves no browser process running', async () => {
  // The render stands for any killed by a timeout or a stopped agent: Remotion's own exit handlers never run.
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { inRenderBrowser } from ${JSON.stringify(RENDER_BROWSER)};
    import { renderBrowserPid } from ${JSON.stringify(LAUNCH)};
    await inRenderBrowser(async (browser) => {
      console.log(await renderBrowserPid(browser));
      await new Promise(() => {});
    }, { device: 'cpu' });
  `], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [chunk] = await once(child.stdout, 'data') as [Buffer];
  const group = Number(chunk.toString().trim());
  assert.equal(processGroupAlive(group), true);
  child.kill('SIGKILL');
  assert.equal(await processGroupEnds(group, 10_000), true, `the browser's process group ${group} outlived its render`);
});
