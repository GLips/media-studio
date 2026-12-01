// render-drawings.ts: a render's drawings prepared in Node, ahead of the pages that paint them. A page evaluating and
// compiling a drawing itself spends ~5 s of its own thread on the oil card's, while its GPU waits; here workers do
// it (faster, and beside the paint), and the page adopts each prepared drawing as one buffer
// (painting-render-drawings.ts). A page asks for the drawing its frame needs now, and for those its next frames will.
// Node only.

import { createServer } from 'node:http';
import { text } from 'node:stream/consumers';
import { Worker } from 'node:worker_threads';
import { paintingDrawingKey, type PaintingDrawingAsk } from '#lib/paint/document/models/painting-drawing-transfer.ts';
import type { PaintingValuesProp } from '#lib/picture/video/models/composition-props.ts';
import { listenOnRenderLoopback } from '#lib/platform/browser/engine/render-loopback.ts';
import { traceClock, type TraceCollector } from '#lib/platform/trace/engine/trace-collector.ts';
import type { RenderDrawingsAsk, RenderDrawingsSaid, RenderDrawingsWork } from './render-drawings-worker.ts';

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

/** A render's prepared drawings: where its pages ask for them. */
export type RenderDrawings = { readonly url: string };

type DrawingJob = { readonly ask: PaintingDrawingAsk; readonly ahead: boolean; readonly settle: (said: RenderDrawingsSaid) => void };
type PreparedDrawing = { readonly done: Promise<ArrayBuffer>; bytes: number };

/** The key a drawing asked with these selections is prepared under: two pages asking alike share it. */
const drawingJobKey = ({ source, values, selections }: PaintingDrawingAsk) => `${paintingDrawingKey(source, values)}\u0000${JSON.stringify(selections)}`;

/**
 * Starts `project`'s drawing workers at `paintingValues` and serves what they prepare: `GET /sources` names the
 * painting sources they serve; `POST` takes a PaintingDrawingAsk and answers it packed, `?ahead` queueing it behind
 * every ask a frame waits on, `?hurry` moving one asked ahead to the front. Each preparation is recorded in `trace`.
 */
export async function serveRenderDrawings(project: string, { paintingValues, trace }: { paintingValues?: PaintingValuesProp; trace: TraceCollector }): Promise<RenderDrawings> {
  const work: RenderDrawingsWork = { project, ...(paintingValues && { paintingValues }) }, queue: DrawingJob[] = [], idle: Worker[] = [];
  const asked = new Map<number, { readonly job: DrawingJob; readonly start: number }>();
  let nextId = 0;
  const dispatch = () => {
    while (idle.length && queue.length) {
      const job = queue.shift()!, id = nextId++, worker = idle.pop()!;
      asked.set(id, { job, start: traceClock() });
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
    worker.once('error', failed);
    worker.once('exit', (code) => failed(new Error(`a worker preparing drawings exited ${code}`)));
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
          if ('buffer' in said) {
            entry.bytes = said.buffer.byteLength;
            keptBytes += entry.bytes;
            for (const [oldKey, old] of kept) {
              if (keptBytes <= RENDER_DRAWINGS_KEPT_BYTES) break;
              kept.delete(oldKey);
              keptBytes -= old.bytes;
            }
            resolve(said.buffer);
          } else if ('error' in said) {
            kept.delete(key);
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

  const server = createServer((request, response) => {
    const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
    void (async () => {
      try {
        const served = await sources;
        if (request.method === 'GET') {
          response.writeHead(200, { ...headers, 'content-type': 'application/json' }).end(JSON.stringify([...served]));
          return;
        }
        // SAFETY: a render's pages post PaintingDrawingAsks (painting-render-drawings.ts), and nothing else reaches this loopback port.
        const ask = JSON.parse(await text(request)) as PaintingDrawingAsk;
        if (!served.has(ask.source)) {
          response.writeHead(404, { ...headers, 'content-type': 'text/plain' }).end(`no painting source the video imports is named ${ask.source}`);
          return;
        }
        const query = new URL(request.url ?? '/', 'http://loopback').searchParams;
        if (query.has('hurry')) {
          hurry(ask);
          response.writeHead(204, headers).end();
          return;
        }
        const buffer = await prepared(ask, query.has('ahead'));
        response.writeHead(200, { ...headers, 'content-type': 'application/octet-stream', 'content-length': buffer.byteLength }).end(Buffer.from(buffer));
      } catch (error) {
        response.writeHead(500, { ...headers, 'content-type': 'text/plain' }).end(error instanceof Error ? error.message : String(error));
      }
    })();
  });
  const port = await listenOnRenderLoopback(server);
  return { url: `http://127.0.0.1:${port}/drawings` };
}
