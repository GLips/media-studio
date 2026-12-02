// render-drawings.ts: a render's drawings prepared in Node, ahead of the pages that paint them. A page evaluating and
// compiling the oil card's drawing itself spends ~5 s of its own thread while its GPU waits; here workers do it, and
// the page adopts each as one buffer (painting-render-drawings.ts). A page asks for its frame's drawing now, and for
// its next frames' ahead.
//
// A pool (workers, and what they prepared) serves a session per render: the render's own, or a resident one
// (render-drawings-daemon.ts). A render starting where one of the project's started before has what that one first
// asked for prepared before any page asks. Only asks are remembered, never what they made. Node only.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { Worker } from 'node:worker_threads';
import { paintingDrawingKey, type PaintingDrawingAsk, type PaintingDrawingsListed, type PaintingSelectionAsk } from '#lib/paint/document/models/painting-drawing-transfer.ts';
import type { PaintingValuesProp } from '#lib/picture/video/models/composition-props.ts';
import { listenOnRenderLoopback } from '#lib/platform/browser/engine/render-loopback.ts';
import type { TraceCollector } from '#lib/platform/trace/engine/trace-collector.ts';
import type { TraceAttributes } from '#lib/platform/trace/models/trace-model.ts';
import type { RenderDrawingsAsk, RenderDrawingsModules, RenderDrawingsSaid, RenderDrawingsWork } from './render-drawings-worker.ts';
import { paintCacheDir } from './render-paint-cache.ts';

/**
 * Workers preparing drawings at once: a page asks for its next few while one paints, and the browsers' start, the
 * placements' workers and the page's own thread want cores too.
 */
const RENDER_DRAWING_WORKERS = 3;
/**
 * Bytes of prepared drawings kept for a page that hasn't asked yet, a second page asking again, or the next render:
 * the oil card's are ~47 MB each, so about twenty.
 */
const RENDER_DRAWINGS_KEPT_BYTES = 1 << 30;

/** Drawings remembered as a render's first frames': its pages' first, two lanes' worth with room to spare. */
const RENDER_DRAWINGS_FIRST_ASKS = 4;
/**
 * Drawings remembered as a render's first asked ahead: two lanes' worth of a plane's next few. A page can ask them only
 * once its first drawing has come and compiled its shot, so remembered they're prepared as the next render starts.
 */
const RENDER_DRAWINGS_FIRST_AHEAD = 8;

/**
 * A render's prepared drawings: where its pages ask for them; `expect`, told the first frame it draws before its pages
 * load, which prepares what a render from that frame first asked for before; and `recordSpans`, which traces what a
 * resident pool did for it since last asked (a pool of the render's own traces as it goes).
 */
export type RenderDrawings = { readonly url: string; readonly expect: (frame: number) => void; readonly recordSpans: () => Promise<void> };

/** A pool's span: what it did, in wall-clock ms (performance.timeOrigin's), as a trace in another process records it. */
export type RenderDrawingsSpan = { readonly name: string; readonly start: number; readonly end: number; readonly track: string; readonly attributes?: TraceAttributes };

/** Now, in wall-clock ms, which every process on the machine reads alike. */
export const renderDrawingsNow = () => performance.timeOrigin + performance.now();

const traceSecondsOf = (ms: number) => (ms - performance.timeOrigin) / 1000;

/** `span` recorded in `trace`, its wall-clock ms read as this process's traceClock seconds. */
export function recordRenderDrawingsSpan(trace: TraceCollector, { name, start, end, track, attributes }: RenderDrawingsSpan): void {
  trace.record(name, { start: traceSecondsOf(start), end: traceSecondsOf(end), track, ...(attributes && { attributes }) });
}

/** A pool of workers preparing one project's drawings at one set of painting values, and what they've prepared. */
export type RenderDrawingsPool = {
  /** The painting sources its workers serve, once they've loaded. */
  readonly sources: Promise<ReadonlySet<string>>;
  /** The modules its first worker loaded. */
  readonly modules: Promise<RenderDrawingsModules>;
  /** The drawing `ask` prepared, kept or queued, behind every frame's ask when `ahead`; a queued one asked now moves up. */
  readonly prepared: (ask: PaintingDrawingAsk, ahead: boolean) => Promise<ArrayBuffer | null>;
  /** Moves `ask`, if it's queued, before every other: a frame waits on it now. */
  readonly hurry: (ask: PaintingDrawingAsk) => void;
  /** Whether every worker it started still runs: one that died is never replaced, so a pool short of one is. */
  readonly whole: () => boolean;
  /** Ends its workers; whatever they held fails, and each page asking evaluates its own. */
  readonly close: () => Promise<void>;
};

type DrawingJob = { readonly ask: PaintingDrawingAsk; readonly ahead: boolean; readonly settle: (said: RenderDrawingsSaid) => void };
type PreparedDrawing = { readonly done: Promise<ArrayBuffer | null>; bytes: number };

/** The key a drawing asked with these selections is prepared under: two pages asking alike share it. */
const drawingJobKey = ({ source, values, selections }: PaintingDrawingAsk) => `${paintingDrawingKey(source, values)}\u0000${JSON.stringify(selections)}`;

/** Starts a pool preparing `work`'s drawings, each span it makes told to `record`. */
export function startRenderDrawingsPool(work: RenderDrawingsWork, record: (span: RenderDrawingsSpan) => void): RenderDrawingsPool {
  const queue: DrawingJob[] = [], idle: Worker[] = [], workers: Worker[] = [];
  const asked = new Map<number, { readonly job: DrawingJob; readonly start: number; readonly worker: Worker }>();
  let living = RENDER_DRAWING_WORKERS, nextId = 0;
  const dispatch = () => {
    while (idle.length && queue.length) {
      const job = queue.shift()!, id = nextId++, worker = idle.pop()!;
      asked.set(id, { job, start: renderDrawingsNow(), worker });
      const message: RenderDrawingsAsk = { id, ask: job.ask };
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker thread's port, not a window
      worker.postMessage(message);
    }
  };
  const loading = Promise.all(Array.from({ length: RENDER_DRAWING_WORKERS }, (_, lane) => new Promise<Extract<RenderDrawingsSaid, { sources: unknown }>>((ready, failed) => {
    const worker = new Worker(new URL('render-drawings-worker.ts', import.meta.url), { workerData: work }), start = renderDrawingsNow(), track = `drawings ${lane}`;
    workers.push(worker);
    worker.on('message', (said: RenderDrawingsSaid) => {
      if ('sources' in said) {
        record({ name: 'drawings worker loading', start, end: renderDrawingsNow(), track });
        ready(said);
      } else {
        const { job, start: began } = asked.get(said.id)!;
        asked.delete(said.id);
        record({
          name: `preparing ${job.ask.source}`, start: began, end: renderDrawingsNow(), track, attributes: {
            asked: job.ahead ? 'ahead' : 'now',
            ...('buffer' in said && {
              evaluate: { value: said.evaluateMs, unit: 'ms' }, compile: { value: said.compileMs, unit: 'ms' }, pack: { value: said.packMs, unit: 'ms' },
              bytes: { value: said.buffer.byteLength, unit: 'B' },
            }),
          },
        });
        job.settle(said);
      }
      idle.push(worker);
      dispatch();
    });
    // A worker dying after it loaded (out of memory on a drawing, say) fails what it held and leaves the pool: each
    // page asking is told, and evaluates its own, rather than wait on an answer that never comes.
    let dead = false;
    // Once: a worker that throws emits 'error', then 'exit'.
    const died = (error: Error) => {
      if (dead) return;
      dead = true;
      failed(error);
      if (idle.includes(worker)) idle.splice(idle.indexOf(worker), 1);
      living--;
      for (const [id, held] of asked) {
        if (held.worker !== worker) continue;
        asked.delete(id);
        held.job.settle({ id, error: error.message });
      }
      if (living === 0) for (const job of queue.splice(0)) job.settle({ id: -1, error: error.message });
    };
    worker.once('error', died);
    worker.once('exit', (code) => died(new Error(`a worker preparing drawings exited ${code}`)));
    // Unref'd, it lasts as long as its process does and never holds it open. Warning: after its listeners, since a
    // 'message' listener refs the worker again.
    worker.unref();
  })));
  const sources = loading.then(([first]): ReadonlySet<string> => new Set(first.sources)), modules = loading.then(([first]) => first.modules);
  // A failure is told to each page that asks; none may be left waiting, and the render goes on without them.
  sources.catch((error: Error) => process.stderr.write(`  preparing drawings in Node failed: ${error.message}\n`));
  modules.catch(() => {});

  const hurry = (ask: PaintingDrawingAsk) => {
    const key = drawingJobKey(ask), waiting = queue.findIndex((job) => drawingJobKey(job.ask) === key);
    if (waiting > 0) queue.unshift(...queue.splice(waiting, 1));
  };
  const kept = new Map<string, PreparedDrawing>();
  let keptBytes = 0;
  const prepared = (ask: PaintingDrawingAsk, ahead: boolean): Promise<ArrayBuffer | null> => {
    if (living === 0) return Promise.reject(new Error('every worker preparing drawings has died'));
    const key = drawingJobKey(ask), known = kept.get(key);
    if (known) {
      kept.delete(key);
      kept.set(key, known);
      if (!ahead) hurry(ask);
      return known.done;
    }
    const entry: PreparedDrawing = {
      bytes: 0,
      done: new Promise<ArrayBuffer | null>((resolve, reject) => {
        const settle = (said: RenderDrawingsSaid) => {
          // Evicted while it was prepared, it's answered but no longer kept: its bytes aren't counted, nor is a newer
          // entry under its key dropped for its failure.
          const current = kept.get(key) === entry;
          if ('buffer' in said && !current) resolve(said.buffer);
          else if ('buffer' in said) {
            entry.bytes = said.buffer.byteLength;
            keptBytes += entry.bytes;
            for (const [oldKey, old] of kept) {
              if (keptBytes <= RENDER_DRAWINGS_KEPT_BYTES) break;
              kept.delete(oldKey);
              keptBytes -= old.bytes;
            }
            resolve(said.buffer);
          } else if ('needsCanvas' in said) {
            if (current) kept.delete(key);
            resolve(null);
          } else if ('error' in said) {
            if (current) kept.delete(key);
            reject(new Error(said.error));
          }
        };
        const job = { ask, ahead, settle };
        if (ahead) queue.push(job);
        else queue.unshift(job);
      }),
    };
    entry.done.catch(() => {});
    kept.set(key, entry);
    dispatch();
    return entry.done;
  };
  return { sources, modules, prepared, hurry, whole: () => living === RENDER_DRAWING_WORKERS, close: async () => void (await Promise.all(workers.map((worker) => worker.terminate()))) };
}

/** What renders of one project at one set of painting values first asked for, by the frame each started at. */
type RenderDrawingsFirstAsks = Record<string, readonly PaintingDrawingAsk[]>;

/**
 * Where `project`'s first asks at `paintingValues` are kept: beside the solved paint in `cacheDir` (paintCacheDir's),
 * so a render started cold (a fresh STUDIO_PAINT_CACHE, as the bench's rows are) remembers nothing either.
 */
export function renderDrawingsFirstAsksFile(project: string, paintingValues: PaintingValuesProp | undefined, cacheDir: string): string {
  const named = createHash('sha256').update(`${project}\u0000${JSON.stringify(paintingValues ?? null)}`).digest('hex').slice(0, 16);
  return join(cacheDir, 'drawing-asks', `${named}.json`);
}

/** First asks as read from their file and noted since: one store per file, shared by every session in a process. */
export type RenderDrawingsFirstAsksStore = { readonly file: string; readonly asks: RenderDrawingsFirstAsks; news: boolean };

/** The first asks kept in `file` (renderDrawingsFirstAsksFile's), as a store sessions note into. */
export function readRenderDrawingsFirstAsks(file: string): RenderDrawingsFirstAsksStore {
  try {
    // SAFETY: written only by this module, as RenderDrawingsFirstAsks.
    return { file, asks: JSON.parse(readFileSync(file, 'utf8')) as RenderDrawingsFirstAsks, news: false };
  } catch {
    // None yet, or a torn write: remembering nothing costs only the head start.
    return { file, asks: {}, news: false };
  }
}

/** One render's use of a pool: the first frame it draws, what its pages first asked for, and the selections they carried. */
export type RenderDrawingsSession = {
  /** What a page starts with: the sources served, and the selections to ask of each, as this render first asks. */
  readonly listed: (served: ReadonlySet<string>) => PaintingDrawingsListed;
  /**
   * Notes `ask`: its selections as its source's, and, among this render's first asked `now` or `ahead`, its drawing, to
   * be remembered; one a page only `compiled` notes its selections.
   */
  readonly noteAsk: (ask: PaintingDrawingAsk, how: 'now' | 'ahead' | 'compiled') => void;
  /** Told the render's first frame (only the first telling counts), prepares what a render from there first asked for. */
  readonly expect: (frame: number) => void;
  /** Writes its store's first asks, if anything is new, to their file. */
  readonly remember: () => void;
};

/** A session of `pool`'s, noting its first asks in `store`. */
export function openRenderDrawingsSession(pool: RenderDrawingsPool, store: RenderDrawingsFirstAsksStore): RenderDrawingsSession {
  const firstAsks = store.asks, selectionsOf = new Map<string, readonly PaintingSelectionAsk[]>();
  let starting: { readonly frame: number; readonly now: PaintingDrawingAsk[]; readonly ahead: PaintingDrawingAsk[] } | null = null;
  return {
    listed: (served) => ({
      sources: [...served], selections: Object.fromEntries((starting ? firstAsks[starting.frame] ?? [] : []).map(({ source, selections }) => [source, selections])),
    }),
    noteAsk(ask, how) {
      let noted = false;
      if (ask.selections.length && JSON.stringify(selectionsOf.get(ask.source)) !== JSON.stringify(ask.selections)) {
        selectionsOf.set(ask.source, ask.selections);
        noted = true;
      }
      const key = paintingDrawingKey(ask.source, ask.values);
      const sameDrawing = (first: PaintingDrawingAsk) => paintingDrawingKey(first.source, first.values) === key;
      if (starting && how !== 'compiled' && !starting.now.some(sameDrawing)) {
        const ahead = starting.ahead.findIndex(sameDrawing);
        if (how === 'now' && starting.now.length < RENDER_DRAWINGS_FIRST_ASKS) {
          // One asked ahead, then by a frame (another lane's first), is a frame's first.
          if (ahead !== -1) starting.ahead.splice(ahead, 1);
          starting.now.push(ask);
          noted = true;
        } else if (how === 'ahead' && ahead === -1 && starting.ahead.length < RENDER_DRAWINGS_FIRST_AHEAD) {
          starting.ahead.push(ask);
          noted = true;
        }
      }
      if (!noted || !starting) return;
      // A frame's own first: each is prepared in this order, ahead of what's asked ahead.
      firstAsks[starting.frame] = [...starting.now, ...starting.ahead].map((first): PaintingDrawingAsk => ({ source: first.source, values: first.values, selections: selectionsOf.get(first.source) ?? first.selections }));
      store.news = true;
    },
    expect(frame) {
      if (starting) return;
      starting = { frame, now: [], ahead: [] };
      const known = firstAsks[frame] ?? [];
      for (const ask of known) selectionsOf.set(ask.source, ask.selections);
      void pool.sources.then((served) => known.filter(({ source }) => served.has(source)).map((ask) => pool.prepared(ask, true).catch(() => {})), () => {});
    },
    remember() {
      if (!store.news) return;
      store.news = false;
      mkdirSync(dirname(store.file), { recursive: true });
      writeFileSync(store.file, JSON.stringify(firstAsks));
    },
  };
}

const ASK_HEADERS = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };

/**
 * Answers a page's `request` of `session`: `GET` lists the sources and first selections; `POST` answers a
 * PaintingDrawingAsk packed, `?ahead` behind every ask a frame waits on, `?hurry` moving one asked ahead to the front,
 * `?compiled` only noting what a page compiled.
 */
export async function answerRenderDrawingsAsk(pool: RenderDrawingsPool, session: RenderDrawingsSession, request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const served = await pool.sources;
    if (request.method === 'GET') {
      response.writeHead(200, { ...ASK_HEADERS, 'content-type': 'application/json' }).end(JSON.stringify(session.listed(served)));
      return;
    }
    // SAFETY: a render's pages post PaintingDrawingAsks (painting-render-drawings.ts), and nothing else reaches this loopback port.
    const ask = JSON.parse(await text(request)) as PaintingDrawingAsk;
    if (!served.has(ask.source)) {
      response.writeHead(404, { ...ASK_HEADERS, 'content-type': 'text/plain' }).end(`no painting source the video imports is named ${ask.source}`);
      return;
    }
    const query = new URL(request.url ?? '/', 'http://loopback').searchParams;
    if (query.has('compiled') || query.has('hurry')) {
      if (query.has('compiled')) session.noteAsk(ask, 'compiled');
      else pool.hurry(ask);
      response.writeHead(204, ASK_HEADERS).end();
      return;
    }
    session.noteAsk(ask, query.has('ahead') ? 'ahead' : 'now');
    const buffer = await pool.prepared(ask, query.has('ahead'));
    if (!buffer) {
      response.writeHead(204, ASK_HEADERS).end();
      return;
    }
    response.writeHead(200, { ...ASK_HEADERS, 'content-type': 'application/octet-stream', 'content-length': buffer.byteLength }).end(Buffer.from(buffer));
  } catch (error) {
    response.writeHead(500, { ...ASK_HEADERS, 'content-type': 'text/plain' }).end(error instanceof Error ? error.message : String(error));
  }
}

/**
 * A pool of this render's own preparing `project`'s drawings at `paintingValues`, served to its pages, each span
 * traced in `trace` as it's made: what a render uses when no resident pool serves it.
 */
export async function serveRenderDrawings(project: string, { paintingValues, trace }: { paintingValues?: PaintingValuesProp; trace: TraceCollector }): Promise<RenderDrawings> {
  const pool = startRenderDrawingsPool({ project, ...(paintingValues && { paintingValues }) }, (span) => recordRenderDrawingsSpan(trace, span));
  const session = openRenderDrawingsSession(pool, readRenderDrawingsFirstAsks(renderDrawingsFirstAsksFile(project, paintingValues, paintCacheDir())));
  // Written once, as the render's process exits: two planes compiling a source differently would otherwise rewrite it
  // every frame. A render that crashes remembers nothing, costing only the next one's head start.
  process.once('exit', () => session.remember());
  const port = await listenOnRenderLoopback(createServer((request, response) => void answerRenderDrawingsAsk(pool, session, request, response)));
  return { url: `http://127.0.0.1:${port}/drawings`, expect: session.expect, recordSpans: async () => {} };
}
