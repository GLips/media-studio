// render-drawings-resident.ts: a render's drawings from the checkout's resident pool (render-drawings-daemon.ts),
// started when none runs, so drawings prepared for one render serve the next: re-rendering an unchanged painting's
// frame starts with its drawing ready. When the pool can't be reached or started, the render prepares its own
// (render-drawings.ts), and a pool dying mid-render leaves each page evaluating its own: a slower render, never a
// failed one. Node only.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { PaintingValuesProp } from '#lib/picture/video/models/composition-props.ts';
import { studioProcessRunning, thisStudioProcess, type StudioProcessIdentity } from '#lib/platform/process/engine/studio-process.ts';
import { STUDIO_ROOT } from '#lib/platform/project/engine/studio-project.ts';
import { studioUserCacheDir } from '#lib/platform/temp/engine/studio-user-cache.ts';
import { traceClock, type TraceCollector } from '#lib/platform/trace/engine/trace-collector.ts';
import { recordRenderDrawingsSpan, serveRenderDrawings, type RenderDrawings, type RenderDrawingsSpan } from './render-drawings.ts';
import { paintCacheDir } from './render-paint-cache.ts';

/** How long a render waits for a pool it started to listen before preparing its own: a start is ~0.3 s. */
const RENDER_DRAWINGS_DAEMON_START_MS = 5000;

/** Where this checkout's pool says where it listens: one pool a checkout, each running its own code. */
export const renderDrawingsDaemonDir = () => studioUserCacheDir('render-drawings', createHash('sha256').update(realpathSync(STUDIO_ROOT)).digest('hex').slice(0, 16));

/** What a listening pool writes, `daemon.json` in its folder: its process, its loopback port, and the token a session opens with. */
export type RenderDrawingsDaemonListening = { readonly process: StudioProcessIdentity; readonly port: number; readonly token: string };

/** The header a render opens a session with, holding daemon.json's token. */
export const RENDER_DRAWINGS_DAEMON_TOKEN_HEADER = 'x-studio-drawings-token';

/** How long a render waits on the pool to open its session, and to hand over its spans, before going without. */
const RENDER_DRAWINGS_DAEMON_OPEN_MS = 5000, RENDER_DRAWINGS_DAEMON_SPANS_MS = 1000;

/** What a render opens a session with: its project, painting values, solved-paint folder, and its own process. */
export type RenderDrawingsDaemonOpen = { readonly project: string; readonly paintingValues?: PaintingValuesProp; readonly cacheDir: string; readonly render: StudioProcessIdentity };

/** What a pool answers an open session with: its id, and the URL its pages ask. */
export type RenderDrawingsDaemonOpened = { readonly session: string; readonly url: string };

/** The status a pool answers a session with when its own code has changed since it started: start another. */
export const RENDER_DRAWINGS_DAEMON_STALE = 409;

function listeningDaemon(): RenderDrawingsDaemonListening | null {
  try {
    // SAFETY: written only by render-drawings-daemon.ts, as RenderDrawingsDaemonListening.
    const listening = JSON.parse(readFileSync(join(renderDrawingsDaemonDir(), 'daemon.json'), 'utf8')) as RenderDrawingsDaemonListening;
    return studioProcessRunning(listening.process) ? listening : null;
  } catch {
    return null;
  }
}

/** Starts this checkout's pool, its output appended to `daemon.log` in its folder, and waits for it to listen. */
async function startRenderDrawingsDaemon(): Promise<RenderDrawingsDaemonListening> {
  mkdirSync(renderDrawingsDaemonDir(), { recursive: true });
  const log = openSync(join(renderDrawingsDaemonDir(), 'daemon.log'), 'a');
  // A render inside a GPU lease mustn't hand its ticket on: the pool never draws, and outlives the lease.
  const { STUDIO_GPU_LEASE_TICKET: _lease, ...env } = process.env;
  const child = spawn(process.execPath, [new URL('render-drawings-daemon.ts', import.meta.url).pathname], { detached: true, stdio: ['ignore', log, log], env });
  child.unref();
  closeSync(log);
  for (const until = performance.now() + RENDER_DRAWINGS_DAEMON_START_MS; performance.now() < until;) {
    // oxlint-disable-next-line no-await-in-loop -- polling for the pool to say it listens
    await sleep(50);
    const listening = listeningDaemon();
    if (listening) return listening;
    if (child.exitCode !== null && child.exitCode !== 0) throw new Error(`the drawings pool exited ${child.exitCode} as it started (its log: ${join(renderDrawingsDaemonDir(), 'daemon.log')})`);
  }
  throw new Error(`the drawings pool didn't listen within ${RENDER_DRAWINGS_DAEMON_START_MS / 1000} s`);
}

async function openRenderDrawingsDaemonSession(open: RenderDrawingsDaemonOpen): Promise<{ readonly origin: string; readonly opened: RenderDrawingsDaemonOpened; readonly started: boolean }> {
  let started = false;
  for (let tries = 0; ; tries++) {
    let listening = listeningDaemon();
    if (!listening) {
      started = true;
      // oxlint-disable-next-line no-await-in-loop -- a pool to open the session with, started when none runs
      listening = await startRenderDrawingsDaemon();
    }
    const origin = `http://127.0.0.1:${listening.port}`;
    // oxlint-disable-next-line no-await-in-loop -- the next try opens with the pool the last one started
    const response = await fetch(`${origin}/sessions`, {
      method: 'POST', body: JSON.stringify(open), headers: { [RENDER_DRAWINGS_DAEMON_TOKEN_HEADER]: listening.token }, signal: AbortSignal.timeout(RENDER_DRAWINGS_DAEMON_OPEN_MS),
    });
    // A pool whose code changed has stepped aside (it no longer says it listens); the next try starts today's.
    if (response.status === RENDER_DRAWINGS_DAEMON_STALE && tries === 0) continue;
    // oxlint-disable-next-line no-await-in-loop -- read once, on the try that ends the loop
    if (!response.ok) throw new Error(`the drawings pool refused the render (${response.status}): ${await response.text()}`);
    // SAFETY: render-drawings-daemon.ts answers an opened session as RenderDrawingsDaemonOpened.
    // oxlint-disable-next-line no-await-in-loop -- read once, on the try that ends the loop
    return { origin, opened: await response.json() as RenderDrawingsDaemonOpened, started };
  }
}

/**
 * `project`'s drawings at `paintingValues`, from the checkout's resident pool (started if none runs), or else from a
 * pool of the render's own; recorded in `trace` either way.
 */
export async function openRenderDrawings(project: string, { paintingValues, trace }: { paintingValues?: PaintingValuesProp; trace: TraceCollector }): Promise<RenderDrawings> {
  const start = traceClock();
  try {
    const open: RenderDrawingsDaemonOpen = { project: resolve(project), ...(paintingValues && { paintingValues }), cacheDir: paintCacheDir(), render: thisStudioProcess() };
    const { origin, opened, started } = await openRenderDrawingsDaemonSession(open);
    trace.record('drawings pool', { start, end: traceClock(), attributes: { pool: started ? 'started' : 'resident' } });
    const session = `${origin}/sessions/${opened.session}`;
    return {
      url: opened.url,
      // A pool gone mid-render loses only its head start and its spans: each page evaluates its own.
      expect: (frame) => void fetch(`${session}/expect?frame=${frame}`, { method: 'POST' }).catch(() => {}),
      async recordSpans() {
        const response = await fetch(`${session}/spans`, { signal: AbortSignal.timeout(RENDER_DRAWINGS_DAEMON_SPANS_MS) }).catch(() => null);
        // SAFETY: render-drawings-daemon.ts answers a session's spans as RenderDrawingsSpans.
        for (const span of response?.ok ? await response.json() as RenderDrawingsSpan[] : []) recordRenderDrawingsSpan(trace, span);
      },
    };
  } catch (error) {
    process.stderr.write(`  the resident drawings pool couldn't serve this render, so it prepares its own: ${error instanceof Error ? error.message : String(error)}\n`);
    return serveRenderDrawings(project, { ...(paintingValues && { paintingValues }), trace });
  }
}
