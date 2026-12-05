// render-browser-launch.ts: how a render's browser opens, and the Chrome every Remotion call that opens a render page
// is told it runs. Apart from render-browser.ts so a browser keeper (kept-render-browsers.ts) opens browsers as a render
// would without importing what borrows them. Node only.
//
// On Linux (a cloud NVIDIA GPU, remote-render) Chrome is Chrome for Testing with ANGLE over Vulkan, and is asked for
// its GPU info once before any page asks WebGPU for an adapter.
//
// Every browser opened is tethered to this process (tetherRenderBrowser), so it dies with it, SIGKILL included, and
// the first opened in a process sweeps away browsers no tether caught (sweepOrphanedRenderBrowsers).
import { spawn, spawnSync } from 'node:child_process';
import { openBrowser, type ChromiumOptions, type HeadlessBrowser } from '@remotion/renderer';
import type { RenderDevice } from '../models/render-device.ts';

const LINUX = process.platform === 'linux';

/**
 * Every render's browser runs on the GPU: Chrome's compositing goes through its GL backend, which Remotion's default
 * software renderer makes crawl; WebGPU needs no flag. On Linux ANGLE goes over Vulkan: over the NVIDIA driver's EGL,
 * Chrome 157 lists the card but hands WebGPU only SwiftShader.
 */
export const RENDER_CHROMIUM: ChromiumOptions = LINUX ? { gl: 'vulkan' } : { gl: 'angle' };

/** The Chrome options a render on `device` opens with: SwiftShader under ANGLE for the CPU, whose WebGPU it backs too. */
export const renderChromiumFor = (device: RenderDevice): ChromiumOptions => (device === 'cpu' ? { gl: 'swangle' } : RENDER_CHROMIUM);

/**
 * The Chrome a render opens, told to every Remotion call so none fetches another. On Linux it's Chrome for Testing:
 * chrome-headless-shell there has no WebGPU at all ("Failed to create WebGPU Context Provider").
 */
export const RENDER_CHROME_MODE = LINUX ? 'chrome-for-testing' : 'headless-shell';

/** A CDP command Remotion's connection doesn't type, sent on it; its answer is the caller's to read. */
export function sendRenderBrowserCommand(browser: HeadlessBrowser, method: string): Promise<{ value: object }> {
  // SAFETY: Connection.send passes any method through to the browser; Remotion's types list only the ones it sends.
  // Each caller sends a parameterless command whose answer is a CDP result object.
  return (browser.connection.send as (method: string) => Promise<{ value: object }>)(method);
}

function isCdpProcess(value: unknown): value is { type: string; id: number } {
  return typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string' && 'id' in value && typeof value.id === 'number';
}

/** CDP's SystemInfo.getProcessInfo answer, the browser's own process among the rest. */
function isCdpProcessList(value: unknown): value is { processInfo: { type: string; id: number }[] } {
  return typeof value === 'object' && value !== null && 'processInfo' in value && Array.isArray(value.processInfo) && value.processInfo.every(isCdpProcess);
}

/** The pid of `browser`'s own process, as CDP's SystemInfo.getProcessInfo lists it among its helpers. */
export async function renderBrowserPid(browser: HeadlessBrowser): Promise<number> {
  const { value } = await sendRenderBrowserCommand(browser, 'SystemInfo.getProcessInfo');
  const pid = isCdpProcessList(value) ? value.processInfo.find((p) => p.type === 'browser')?.id : undefined;
  if (pid === undefined) throw new Error('a render browser didn\'t say its process');
  return pid;
}

/**
 * Ties `browser` to this process: a detached shell waits on a pipe from it and, once the pipe closes however this
 * process ended, kills the browser's process group. Remotion's own exit handlers miss a SIGKILL, and it launches the
 * browser detached, out of reach of a kill to this process's group.
 */
async function tetherRenderBrowser(browser: HeadlessBrowser): Promise<void> {
  // Remotion launches Chrome detached, so its pid is its process group's, which holds every helper.
  const group = await renderBrowserPid(browser);
  const tether = spawn('/bin/sh', ['-c', 'read _; kill -s KILL -- "-$1" 2>/dev/null', 'render-browser-tether', String(group)], {
    detached: true, stdio: ['pipe', 'ignore', 'ignore'],
  });
  // Unref'd, a finished command exits without waiting on it; the pipe, never written, holds nothing open.
  tether.unref();
  // Ended with the browser's connection, so a browser closed early leaves no group for it to kill.
  browser.connection.transport.websocket.addEventListener('close', () => tether.kill('SIGKILL'));
}

/** A browser Remotion launched, by the profile folder it makes for each and names on the command line. */
const REMOTION_BROWSER_COMMAND = /--user-data-dir=\S*\/puppeteer_dev_chrome_profile-/;

/**
 * The pids in a `ps -o pid=,ppid=,command=` listing of Remotion browsers whose owner died: launchd (pid 1) took them
 * in. Only a browser's root process names a parent of 1; its helpers die with its group.
 */
function orphanedRenderBrowserPids(listing: string): number[] {
  return listing.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+1\s+(.*)$/.exec(line);
    return match && REMOTION_BROWSER_COMMAND.test(match[2]) ? [Number(match[1])] : [];
  });
}

let orphansSwept = false;

/**
 * Kills, once per process, every Remotion browser an earlier process orphaned: one Remotion replaced mid-render
 * (renderFrames opens its own after a crashed page, untethered), or one killed between launch and tether. macOS only:
 * on Linux Remotion launches through `setpriv --pdeathsig`, and a container's pid 1 may be a live render.
 */
function sweepOrphanedRenderBrowsers() {
  if (orphansSwept || process.platform !== 'darwin') return;
  orphansSwept = true;
  const { stdout, error } = spawnSync('ps', ['-ax', '-o', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (error) throw error;
  for (const pid of orphanedRenderBrowserPids(stdout)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // Gone since ps listed it, or another sweep's.
    }
  }
}

/** Opens a render browser of its own on `device`, its GPU process ready for a page's first WebGPU adapter. */
export async function openRenderBrowser(device: RenderDevice = 'gpu'): Promise<HeadlessBrowser> {
  sweepOrphanedRenderBrowsers();
  const browser = await openBrowser('chrome', { chromiumOptions: renderChromiumFor(device), chromeMode: RENDER_CHROME_MODE });
  try {
    await tetherRenderBrowser(browser);
    // On Linux a page's first requestAdapter answers null until the GPU process has reported in; SystemInfo.getInfo
    // waits for that report.
    if (LINUX) await sendRenderBrowserCommand(browser, 'SystemInfo.getInfo');
  } catch (error) {
    // Its caller never gets it, so nothing else would close it.
    await browser.close({ silent: true });
    throw error;
  }
  return browser;
}

/**
 * Attaches to a running render browser through `shim`, an executable that prints the browser's DevTools endpoint as
 * Chrome would and then idles (kept-render-browsers.ts): Remotion takes it for the browser it launched, and closing
 * it ends only the shim.
 */
export const attachRenderBrowser = (shim: string): Promise<HeadlessBrowser> =>
  openBrowser('chrome', { chromiumOptions: RENDER_CHROMIUM, chromeMode: RENDER_CHROME_MODE, browserExecutable: shim });
