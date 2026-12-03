// render-drawings-daemon.ts: the checkout's resident drawings pool, a process of its own a render starts
// (render-drawings-resident.ts) and later renders share. It keeps a pool of workers (render-drawings.ts) for each of the
// last few projects rendered, with what they prepared, and serves each render a session of one.
//
// It never draws, so it never holds the GPU's lease. It exits once no render it served still runs and nothing has
// asked it anything for RENDER_DRAWINGS_DAEMON_IDLE_MS. It never serves stale code: a pool whose painting sources or
// studio code changed since its workers loaded is replaced, and a change to its own code makes it step aside for a
// new one, serving the renders it has until they end. Node only.

import { registerHooks } from 'node:module';
import type { StudioProcessIdentity } from '#lib/platform/process/engine/studio-process.ts';
import type { RenderDrawingsFirstAsksStore, RenderDrawingsPool, RenderDrawingsSession, RenderDrawingsSpan } from './render-drawings.ts';
import type { RenderDrawingsDaemonListening, RenderDrawingsDaemonOpen, RenderDrawingsDaemonOpened } from './render-drawings-resident.ts';

// Registered before any of the studio loads, so it sees every module this process runs.
const loadedUrls = new Set<string>();
registerHooks({
  load(url, context, nextLoad) {
    loadedUrls.add(url);
    return nextLoad(url, context);
  },
});

const { randomUUID, timingSafeEqual } = await import('node:crypto');
const { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } = await import('node:fs');
const { createServer } = await import('node:http');
const { join } = await import('node:path');
const { text } = await import('node:stream/consumers');
const { fileURLToPath } = await import('node:url');
const { listenOnRenderLoopback } = await import('#lib/platform/browser/engine/render-loopback.ts');
const { runningStudioProcesses, studioProcessRunning, thisStudioProcess } = await import('#lib/platform/process/engine/studio-process.ts');
const { STUDIO_ROOT, STUDIO_PAINT_KITS_DIR } = await import('#lib/platform/project/engine/studio-project.ts');
const { answerRenderDrawingsAsk, openRenderDrawingsSession, readRenderDrawingsFirstAsks, renderDrawingsFirstAsksFile, renderDrawingsNow, startRenderDrawingsPool } = await import('./render-drawings.ts');
const { RENDER_DRAWINGS_DAEMON_STALE, RENDER_DRAWINGS_DAEMON_TOKEN_HEADER, renderDrawingsDaemonDir } = await import('./render-drawings-resident.ts');
const { renderDrawingsFilesChangedSince, renderDrawingsFilesListed, renderDrawingsWatchedFiles } = await import('./render-drawings-watch.ts');

/** How long it waits, no render it served running and nothing asked, before it exits: ten minutes. */
const RENDER_DRAWINGS_DAEMON_IDLE_MS = 10 * 60 * 1000;
/** How often it looks for renders that ended, pools no render uses, and its own idleness. */
const RENDER_DRAWINGS_DAEMON_SWEEP_MS = 30 * 1000;
/** Pools kept at once: the project rendered now, and the last one. Each holds up to a gigabyte of drawings. */
const RENDER_DRAWINGS_DAEMON_POOLS = 2;

type DaemonPool = {
  readonly key: string; readonly project: string; readonly pool: RenderDrawingsPool; readonly started: number; readonly listed: readonly string[];
  readonly sessions: Set<DaemonSession>;
};
type DaemonSession = { readonly id: string; readonly render: StudioProcessIdentity; readonly pool: DaemonPool; readonly session: RenderDrawingsSession; readonly spans: RenderDrawingsSpan[] };

const dir = renderDrawingsDaemonDir(), lockFile = join(dir, 'daemon.lock'), listeningFile = join(dir, 'daemon.json'), me = thisStudioProcess(), started = renderDrawingsNow();
// Asked of every session opened: a session runs a project's code, so only what reads daemon.json may open one.
const token = randomUUID(), tokenTold = (told: string | string[] | undefined) =>
  typeof told === 'string' && told.length === token.length && timingSafeEqual(Buffer.from(told), Buffer.from(token));
mkdirSync(dir, { recursive: true });

/**
 * Takes the checkout's lock, unless a running pool holds it: then this one isn't needed. A dead holder's lock is
 * removed and taken afresh, so two pools finding it dead can't both take it.
 */
function takeLock(): boolean {
  for (let tries = 0; tries < 2; tries++) {
    try {
      writeFileSync(lockFile, JSON.stringify(me), { flag: 'wx' });
      return true;
    } catch {
      const holder = (() => {
        try {
          // SAFETY: written only by takeLock, as a StudioProcessIdentity.
          return JSON.parse(readFileSync(lockFile, 'utf8')) as StudioProcessIdentity;
        } catch {
          return null;
        }
      })();
      // Unreadable and young, it's a holder between creating the file and writing it.
      const young = renderDrawingsNow() - (statSync(lockFile, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 2000;
      if ((holder && studioProcessRunning(holder)) || (!holder && young)) return false;
      rmSync(lockFile, { force: true });
    }
  }
  return false;
}
/** Stops saying it listens and gives the lock back, if they're still its own: a new pool may start. */
function stepAside() {
  for (const file of [listeningFile, lockFile]) {
    try {
      // SAFETY: both files name the process that wrote them, at .process or at the top.
      const written = JSON.parse(readFileSync(file, 'utf8')) as { process?: StudioProcessIdentity } & Partial<StudioProcessIdentity>;
      if ((written.process ?? written).pid === me.pid) rmSync(file, { force: true });
    } catch {
      // Already gone.
    }
  }
}
if (!takeLock()) process.exit(0);

const ownFiles = [...loadedUrls].filter((url) => url.startsWith('file:')).map((url) => fileURLToPath(url)).filter((file) => file.startsWith(join(STUDIO_ROOT, 'lib')));
const pools = new Map<string, DaemonPool>(), retired = new Set<DaemonPool>(), sessions = new Map<string, DaemonSession>();
// Read once and shared, so a render's first asks serve the next at once, not only once its session ends.
const firstAsks = new Map<string, RenderDrawingsFirstAsksStore>();
const firstAsksIn = (file: string) => firstAsks.get(file) ?? firstAsks.set(file, readRenderDrawingsFirstAsks(file)).get(file)!;
let lastAsked = renderDrawingsNow(), steppingAside = false;

/**
 * Whether `pool` should be replaced: a worker of its died, or it was loaded before a file its drawings depend on
 * changed, or before a painting or a style's file was added or removed.
 */
async function poolStale(pool: DaemonPool): Promise<boolean> {
  const loaded = await Promise.race([pool.pool.modules, Promise.resolve(null)]).catch(() => 'failed' as const);
  if (loaded === 'failed' || !pool.pool.whole()) return true;
  const listed = renderDrawingsFilesListed(pool.project, STUDIO_PAINT_KITS_DIR);
  if (JSON.stringify(listed) !== JSON.stringify(pool.listed) || renderDrawingsFilesChangedSince(listed, pool.started)) return true;
  // Still loading, it reads what's on disk now.
  return loaded !== null && renderDrawingsFilesChangedSince(renderDrawingsWatchedFiles(loaded, STUDIO_ROOT), pool.started);
}

function retire(pool: DaemonPool) {
  pools.delete(pool.key);
  retired.add(pool);
}

/** A pool for `open`'s project, values and paint folder: the one kept, unless stale, else a new one. */
async function poolFor({ project, paintingValues, cacheDir }: RenderDrawingsDaemonOpen): Promise<DaemonPool> {
  const key = JSON.stringify([project, paintingValues ?? null, cacheDir]), kept = pools.get(key);
  if (kept && !(await poolStale(kept))) {
    pools.delete(key);
    pools.set(key, kept);
    return kept;
  }
  if (kept) retire(kept);
  const pool: DaemonPool = {
    key, project, started: renderDrawingsNow(), listed: renderDrawingsFilesListed(project, STUDIO_PAINT_KITS_DIR), sessions: new Set(),
    pool: startRenderDrawingsPool({ project, ...(paintingValues && { paintingValues }) }, (span) => {
      for (const session of pool.sessions) session.spans.push(span);
    }),
  };
  pools.set(key, pool);
  for (const [oldKey, old] of pools) if (pools.size > RENDER_DRAWINGS_DAEMON_POOLS && oldKey !== key) retire(old);
  return pool;
}

/** Ends what no running render uses: each ended render's session (remembering its first asks), each retired pool. */
async function sweep() {
  const running = new Set(runningStudioProcesses([...sessions.values()].map(({ render }) => render)));
  for (const session of [...sessions.values()].filter(({ render }) => !running.has(render))) {
    session.session.remember();
    session.pool.sessions.delete(session);
    sessions.delete(session.id);
  }
  const unused = [...retired].filter(({ sessions: using }) => using.size === 0);
  for (const pool of unused) retired.delete(pool);
  await Promise.all(unused.map(({ pool }) => pool.close()));
  if (sessions.size === 0 && (steppingAside || renderDrawingsNow() - lastAsked > RENDER_DRAWINGS_DAEMON_IDLE_MS)) {
    stepAside();
    process.exit(0);
  }
}

const json = { 'content-type': 'application/json' };
const server = createServer((request, response) => {
  lastAsked = renderDrawingsNow();
  const [, kind, id, what] = new URL(request.url ?? '/', 'http://loopback').pathname.split('/');
  void (async () => {
    if (kind === 'sessions' && id === undefined && request.method === 'POST') {
      if (!tokenTold(request.headers[RENDER_DRAWINGS_DAEMON_TOKEN_HEADER])) {
        response.writeHead(403).end('open a session with the token in daemon.json');
        return;
      }
      if (steppingAside || renderDrawingsFilesChangedSince(ownFiles, started)) {
        steppingAside = true;
        stepAside();
        response.writeHead(RENDER_DRAWINGS_DAEMON_STALE).end('the drawings pool\'s code changed since it started');
        return;
      }
      // SAFETY: render-drawings-resident.ts opens a session with a RenderDrawingsDaemonOpen, and nothing else reaches this loopback port.
      const open = JSON.parse(await text(request)) as RenderDrawingsDaemonOpen;
      const pool = await poolFor(open), sessionId = randomUUID();
      const session: DaemonSession = { id: sessionId, render: open.render, pool, spans: [], session: openRenderDrawingsSession(pool.pool, firstAsksIn(renderDrawingsFirstAsksFile(open.project, open.paintingValues, open.cacheDir))) };
      pool.sessions.add(session);
      sessions.set(sessionId, session);
      const opened: RenderDrawingsDaemonOpened = { session: sessionId, url: `http://127.0.0.1:${port}/drawings/${sessionId}` };
      response.writeHead(200, json).end(JSON.stringify(opened));
      return;
    }
    const session = id === undefined ? undefined : sessions.get(id);
    if (!session) {
      response.writeHead(404, { 'access-control-allow-origin': '*' }).end(`no render's session is ${id}`);
    } else if (kind === 'drawings') {
      await answerRenderDrawingsAsk(session.pool.pool, session.session, request, response);
    } else if (what === 'expect') {
      session.session.expect(Number(new URL(request.url ?? '/', 'http://loopback').searchParams.get('frame')));
      response.writeHead(204).end();
    } else if (what === 'spans') {
      response.writeHead(200, json).end(JSON.stringify(session.spans.splice(0)));
    } else {
      response.writeHead(404).end();
    }
  })().catch((error: Error) => response.writeHead(500).end(error.message));
});
const port = await listenOnRenderLoopback(server);
// Its sweep's timer is what keeps it running: the server, unref'd, never would.
setInterval(() => void sweep(), RENDER_DRAWINGS_DAEMON_SWEEP_MS);
process.once('exit', () => {
  for (const session of sessions.values()) session.session.remember();
  stepAside();
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => process.exit(0));
const listening: RenderDrawingsDaemonListening = { process: me, port, token };
writeFileSync(`${listeningFile}.${me.pid}`, JSON.stringify(listening));
renameSync(`${listeningFile}.${me.pid}`, listeningFile);
process.stdout.write(`drawings pool ${me.pid} listening on ${port}, for ${STUDIO_ROOT}\n`);
