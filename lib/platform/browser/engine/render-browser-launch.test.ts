import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { openRenderBrowser } from './render-browser-launch.ts';

const RENDER_BROWSER = join(import.meta.dirname, 'render-browser.ts'), LAUNCH = join(import.meta.dirname, 'render-browser-launch.ts');

/**
 * Whether any process is left in group `group`: signal 0 to a group reaches nothing once its last member is gone.
 * EPERM means a member lives but isn't ours to signal; any other error is a bad group, thrown rather than read as alive.
 */
function processGroupAlive(group: number): boolean {
  try {
    process.kill(-group, 0);
    return true;
  } catch (error) {
    // SAFETY: process.kill throws ErrnoExceptions for a valid pid; anything else is rethrown below.
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') return false;
    if (code === 'EPERM') return true;
    throw error;
  }
}

/** Whether group `group` empties within `ms`, polled. */
async function processGroupEnds(group: number, ms: number): Promise<boolean> {
  if (!processGroupAlive(group)) return true;
  if (ms <= 0) return false;
  await sleep(100);
  return processGroupEnds(group, ms - 100);
}

/** The first line `stream` carries, however it's split into chunks. */
function firstLineOf(stream: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    let said = '';
    stream.on('data', (chunk: Buffer) => {
      said += chunk.toString();
      if (said.includes('\n')) resolve(said.slice(0, said.indexOf('\n')));
    });
    stream.on('end', () => reject(new Error(`the child ended its pid pipe after ${JSON.stringify(said)}`)));
  });
}

/**
 * The browser group of a child running `script`, which reports its browser's pid and holds it open, SIGKILLed once it
 * has: Remotion's own exit handlers never run, as when a timeout or a stopped agent kills a render.
 * The pid comes on fd 3 (`reportPid`), not stdout: Remotion's logger prints to stdout while a browser opens.
 */
async function killedHoldingBrowser(script: string): Promise<number> {
  const prelude = `import { writeSync } from 'node:fs';\nimport { renderBrowserPid } from ${JSON.stringify(LAUNCH)};\nconst reportPid = (pid) => writeSync(3, pid + '\\n');`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', `${prelude}\n${script}`], { stdio: ['ignore', 'inherit', 'inherit', 'pipe'] });
  const report = child.stdio[3];
  assert.ok(report && 'on' in report && 'read' in report, 'the child has no pid pipe');
  const said = await firstLineOf(report);
  const group = Number(said.trim());
  assert.ok(Number.isInteger(group) && group > 1, `the child reported ${JSON.stringify(said)}, not a browser's pid`);
  assert.equal(processGroupAlive(group), true);
  child.kill('SIGKILL');
  await once(child, 'exit');
  return group;
}

test('a render SIGKILLed inside its render browser leaves no browser process running', async () => {
  const group = await killedHoldingBrowser(`
    import { inRenderBrowser } from ${JSON.stringify(RENDER_BROWSER)};
    await inRenderBrowser(async (browser) => {
      reportPid(await renderBrowserPid(browser));
      await new Promise(() => {});
    }, { device: 'cpu' });
  `);
  assert.equal(await processGroupEnds(group, 10_000), true, `the browser's process group ${group} outlived its render`);
});

test('the first render browser a process opens kills a Remotion browser an earlier process orphaned', { skip: process.platform !== 'darwin' }, async () => {
  // Opened by Remotion itself, untethered, as renderFrames opens a replacement for a browser whose page crashed.
  const orphan = await killedHoldingBrowser(`
    import { openBrowser } from '@remotion/renderer';
    reportPid(await renderBrowserPid(await openBrowser('chrome', { chromeMode: 'headless-shell' })));
  `);
  await (await openRenderBrowser('cpu')).close({ silent: true });
  assert.equal(await processGroupEnds(orphan, 5000), true, `the orphaned browser's process group ${orphan} survived the sweep`);
});
