// render-drawings.ts: a render's drawings prepared in Node, ahead of the pages that paint them. A page evaluating and
// compiling the oil card's drawing itself spends ~5 s of its own thread while its GPU waits; here workers do it, and
// the page adopts each as one buffer (painting-render-drawings.ts). A page asks for its frame's drawing now, and for
// its next frames' ahead.
//
// A render starting where one of the project's started before prepares what that one first asked for, with the
// selections its pages compiled, before any page asks. Only asks are remembered, never what they made, so a changed
// project or studio costs a wasted preparation at worst. Node only.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { Worker } from 'node:worker_threads';
import { paintingDrawingKey, type PaintingDrawingAsk, type PaintingDrawingsListed, type PaintingSelectionAsk } from '#lib/paint/document/models/painting-drawing-transfer.ts';
import type { PaintingValuesProp } from '#lib/picture/video/models/composition-props.ts';
import { listenOnRenderLoopback } from '#lib/platform/browser/engine/render-loopback.ts';
import { traceClock, type TraceCollector } from '#lib/platform/trace/engine/trace-collector.ts';
import type { RenderDrawingsAsk, RenderDrawingsSaid, RenderDrawingsWork } from './render-drawings-worker.ts';
import { paintCacheDir } from './render-paint-cache.ts';

/**
 * Workers preparing drawings at once: a page asks for its next few while one paints, and the browsers' start, the
 * placements' workers and the page's own thread want cores too.
 */
const RENDER_DRAWING_WORKERS = 3;
/**
 * Bytes of prepared drawings kept for a page that hasn't asked yet, or a second page asking again: the oil card's are
 * ~47 MB each, so about twenty.
 */
const RENDER_DRAWINGS_KEPT_BYTES = 1 << 30;

/** Drawings remembered as a render's first: its pages' first frames, two lanes' worth with room to spare. */
const RENDER_DRAWINGS_FIRST_ASKS = 4;

/**
 * A render's prepared drawings: where its pages ask for them, and `expect`, told the first frame it draws before its
 * pages load, which prepares what a render from that frame first asked for before.
 */
export type RenderDrawings = { readonly url: string; readonly expect: (frame: number) => void };

/** What renders of one project at one set of painting values first asked for, by the frame each started at. */
type RenderDrawingsFirstAsks = Record<string, readonly PaintingDrawingAsk[]>;

/**
 * Where `project`'s first asks at `paintingValues` are kept: beside the solved paint, so a render started cold
 * (a fresh STUDIO_PAINT_CACHE, as the bench's rows are) remembers nothing either.
 */
function renderDrawingsFirstAsksFile(project: string, paintingValues: PaintingValuesProp | undefined): string {
  const named = createHash('sha256').update(`${project}\u0000${JSON.stringify(paintingValues ?? null)}`).digest('hex').slice(0, 16);
  return join(paintCacheDir(), 'drawing-asks', `${named}.json`);
}

function readRenderDrawingsFirstAsks(file: string): RenderDrawingsFirstAsks {
  try {
    // SAFETY: written only by this module, as RenderDrawingsFirstAsks.
    return JSON.parse(readFileSync(file, 'utf8')) as RenderDrawingsFirstAsks;
  } catch {
    // None yet, or a torn write: remembering nothing costs only the head start.
    return {};
  }
}

type DrawingJob = { readonly ask: PaintingDrawingAsk; readonly ahead: boolean; readonly settle: (said: RenderDrawingsSaid) => void };
type PreparedDrawing = { readonly done: Promise<ArrayBuffer>; bytes: number };

/** The key a drawing asked with these selections is prepared under: two pages asking alike share it. */
const drawingJobKey = ({ source, values, selections }: PaintingDrawingAsk) => `${paintingDrawingKey(source, values)}\u0000${JSON.stringify(selections)}`;

/**
 * Serves what `project`'s drawing workers prepare at `paintingValues`, each preparation traced: `GET` lists the sources
 * and first selections; `POST` answers a PaintingDrawingAsk packed, `?ahead` behind every ask a frame waits on,
 * `?hurry` moving one asked ahead to the front, `?compiled` only noting what a page compiled.
 */
export async function serveRenderDrawings(project: string, { paintingValues, trace }: { paintingValues?: PaintingValuesProp; trace: TraceCollector }): Promise<RenderDrawings> {
  const remembered = renderDrawingsFirstAsksFile(project, paintingValues), firstAsks = readRenderDrawingsFirstAsks(remembered);
  const work: RenderDrawingsWork = { project, ...(paintingValues && { paintingValues }) }, queue: DrawingJob[] = [], idle: Worker[] = [];
  const asked = new Map<number, { readonly job: DrawingJob; readonly start: number; readonly worker: Worker }>();
  let living = RENDER_DRAWING_WORKERS;
  let nextId = 0;
  const dispatch = () => {
    while (idle.length && queue.length) {
      const job = queue.shift()!, id = nextId++, worker = idle.pop()!;
      asked.set(id, { job, start: traceClock(), worker });
      const message: RenderDrawingsAsk = { id, ask: job.ask };
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker thread's port, not a window
      worker.postMessage(message);
    }
  };
  const sources = Promise.all(Array.from({ length: RENDER_DRAWING_WORKERS }, (_, lane) => new Promise<readonly string[]>((ready, failed) => {
    const worker = new Worker(new URL('render-drawings-worker.ts', import.meta.url), { workerData: work });
    const loading = traceClock();
    worker.on('message', (said: RenderDrawingsSaid) => {
      if ('sources' in said) {
        trace.record('drawings worker loading', { start: loading, end: traceClock(), track: `drawings ${lane}` });
        ready(said.sources);
      } else {
        const { job, start } = asked.get(said.id)!;
        asked.delete(said.id);
        trace.record(`preparing ${job.ask.source}`, {
          start, end: traceClock(), track: `drawings ${lane}`, attributes: {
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
    const died = (error: Error) => {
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
    // Unref'd, it lasts as long as the render's process does and never holds it open. Warning: after its listeners,
    // since a 'message' listener refs the worker again.
    worker.unref();
  }))).then(([first]) => new Set(first));
  // A failure is told to each page that asks; none may be left waiting, and the render goes on without them.
  sources.catch((error: Error) => process.stderr.write(`  preparing drawings in Node failed: ${error.message}\n`));

  /** Moves `ask`, if it's queued, before every other: a frame waits on it now. */
  const hurry = (ask: PaintingDrawingAsk) => {
    const key = drawingJobKey(ask), waiting = queue.findIndex((job) => drawingJobKey(job.ask) === key);
    if (waiting > 0) queue.unshift(...queue.splice(waiting, 1));
  };
  const kept = new Map<string, PreparedDrawing>();
  let keptBytes = 0;
  /** The drawing `ask` prepared, kept or queued, behind every frame's ask when `ahead`; a queued one asked now moves up. */
  const prepared = (ask: PaintingDrawingAsk, ahead: boolean): Promise<ArrayBuffer> => {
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
      done: new Promise<ArrayBuffer>((resolve, reject) => {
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

  /** The frame this render starts at, its pages' first asks so far, and the selections each source's asks last carried. */
  let starting: { readonly frame: number; readonly asks: PaintingDrawingAsk[] } | null = null;
  const selectionsOf = new Map<string, readonly PaintingSelectionAsk[]>();
  /** Notes `ask`: its selections as its source's, and, among this render's first, its drawing, to be remembered. */
  const noteAsk = (ask: PaintingDrawingAsk, ahead: boolean) => {
    let news = false;
    if (ask.selections.length && JSON.stringify(selectionsOf.get(ask.source)) !== JSON.stringify(ask.selections)) {
      selectionsOf.set(ask.source, ask.selections);
      news = true;
    }
    const key = paintingDrawingKey(ask.source, ask.values);
    if (starting && !ahead && starting.asks.length < RENDER_DRAWINGS_FIRST_ASKS && !starting.asks.some((first) => paintingDrawingKey(first.source, first.values) === key)) {
      starting.asks.push(ask);
      news = true;
    }
    if (news && starting) firstAsks[starting.frame] = starting.asks.map((first) => ({ ...first, selections: selectionsOf.get(first.source) ?? first.selections }));
    if (news && starting && !remembering) {
      remembering = true;
      // Written once, as the render's process exits: two planes compiling a source differently would otherwise
      // rewrite it every frame. A render that crashes remembers nothing, costing only the next one's head start.
      process.once('exit', () => {
        mkdirSync(dirname(remembered), { recursive: true });
        writeFileSync(remembered, JSON.stringify(firstAsks));
      });
    }
  };
  let remembering = false;
  /** What a page starts with: the sources served, and the selections to ask of each, as this render first asks. */
  const listed = (served: ReadonlySet<string>): PaintingDrawingsListed => ({
    sources: [...served], selections: Object.fromEntries((starting ? firstAsks[starting.frame] ?? [] : []).map(({ source, selections }) => [source, selections])),
  });

  const server = createServer((request, response) => {
    const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
    void (async () => {
      try {
        const served = await sources;
        if (request.method === 'GET') {
          response.writeHead(200, { ...headers, 'content-type': 'application/json' }).end(JSON.stringify(listed(served)));
          return;
        }
        // SAFETY: a render's pages post PaintingDrawingAsks (painting-render-drawings.ts), and nothing else reaches this loopback port.
        const ask = JSON.parse(await text(request)) as PaintingDrawingAsk;
        if (!served.has(ask.source)) {
          response.writeHead(404, { ...headers, 'content-type': 'text/plain' }).end(`no painting source the video imports is named ${ask.source}`);
          return;
        }
        const query = new URL(request.url ?? '/', 'http://loopback').searchParams;
        if (query.has('compiled')) {
          noteAsk(ask, true);
          response.writeHead(204, headers).end();
          return;
        }
        if (query.has('hurry')) {
          hurry(ask);
          response.writeHead(204, headers).end();
          return;
        }
        noteAsk(ask, query.has('ahead'));
        const buffer = await prepared(ask, query.has('ahead'));
        response.writeHead(200, { ...headers, 'content-type': 'application/octet-stream', 'content-length': buffer.byteLength }).end(Buffer.from(buffer));
      } catch (error) {
        response.writeHead(500, { ...headers, 'content-type': 'text/plain' }).end(error instanceof Error ? error.message : String(error));
      }
    })();
  });
  const port = await listenOnRenderLoopback(server);
  return {
    url: `http://127.0.0.1:${port}/drawings`,
    expect(frame) {
      // The first frame drawn names the render; a later pass, or a lane's next chunk, starts nothing new.
      if (starting) return;
      starting = { frame, asks: [] };
      const known = firstAsks[frame] ?? [];
      for (const ask of known) selectionsOf.set(ask.source, ask.selections);
      void sources.then((served) => known.filter(({ source }) => served.has(source)).map((ask) => prepared(ask, true).catch(() => {})), () => {});
    },
  };
}
