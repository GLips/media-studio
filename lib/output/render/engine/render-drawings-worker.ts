// render-drawings-worker.ts: one of render-drawings.ts's worker threads. Loads the project's video as Node can,
// noting each painting source it imports, then prepares each drawing it's asked for, posting it packed, the buffer
// moved, not copied. Node only.

import { PaintingCanvasNeeded } from '#lib/paint/document/models/painting-canvas.ts';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import type { PaintingDrawingAsk } from '#lib/paint/document/models/painting-drawing-transfer.ts';
import type { PaintingValuesProp } from '#lib/picture/video/models/composition-props.ts';

/** What the render starts its workers with: its project, and the values its paintings are painted at. */
export type RenderDrawingsWork = { readonly project: string; readonly paintingValues?: PaintingValuesProp };

/** What a worker is sent: a drawing to prepare, by the id its answer carries. */
export type RenderDrawingsAsk = { readonly id: number; readonly ask: PaintingDrawingAsk };

/**
 * The modules a worker loaded, as file URLs: each import (`[importer, imported]`), and the painting sources. Whatever
 * its drawings depend on is among them, so a resident pool watches them to know when it's stale.
 */
export type RenderDrawingsModules = { readonly imports: readonly (readonly [string, string])[]; readonly paintings: readonly string[]; readonly preloaded: readonly string[] };

/** What a worker says: the sources it serves and the modules it loaded, then each drawing prepared or why it couldn't be. */
export type RenderDrawingsSaid =
  | { readonly sources: readonly string[]; readonly modules: RenderDrawingsModules }
  | { readonly id: number; readonly buffer: ArrayBuffer; readonly evaluateMs: number; readonly compileMs: number; readonly packMs: number }
  | { readonly id: number; readonly error: string }
  | { readonly id: number; readonly needsCanvas: true };

const sourceUrls = new Set<string>(), imports: (readonly [string, string])[] = [];
// Registered before the video loads, after the tsx hooks, so it sees every module those load.
await import('./tsx-test-hooks.ts');
const { PAINTING_SOURCE_SUFFIX, paintingSourceName, setPaintingValueOverrides } = await import('#lib/paint/document/models/painting-source.ts');
registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    if (context.parentURL) imports.push([context.parentURL, resolved.url]);
    return resolved;
  },
  load(url, context, nextLoad) {
    if (url.endsWith(PAINTING_SOURCE_SUFFIX)) sourceUrls.add(url);
    return nextLoad(url, context);
  },
});
const { loadPaintingSource } = await import('#lib/paint/document/engine/painting-source-load.ts');
const { createPaintingDrawingPreparer } = await import('#lib/paint/document/engine/painting-drawings-prepared.ts');
const { importProjectVideo } = await import('./project-video.ts');
// SAFETY: render-drawings.ts starts this worker with a RenderDrawingsWork, and nothing else does.
const { project, paintingValues } = workerData as RenderDrawingsWork;
if (paintingValues) setPaintingValueOverrides(paintingValues);
await importProjectVideo(project);
const loaded = await Promise.all([...sourceUrls].map((url) => loadPaintingSource(fileURLToPath(url))));
// Two sources of one name can't be told apart by a page's ask: neither is served, and the page evaluates its own.
const named = new Map<string, Set<(typeof loaded)[number]>>();
for (const source of loaded) named.set(paintingSourceName(source), (named.get(paintingSourceName(source)) ?? new Set()).add(source));
const sources = new Map([...named].flatMap(([name, all]) => (all.size === 1 ? [[name, [...all][0]] as const] : [])));
const preparer = createPaintingDrawingPreparer(sources), port = parentPort!;
const say = (said: RenderDrawingsSaid, transfer: ArrayBuffer[] = []) => port.postMessage(said, transfer);
port.on('message', ({ id, ask }: RenderDrawingsAsk) => {
  preparer.prepare(ask).then((packed) => say({ id, ...packed }, [packed.buffer]), (error: Error) => say(error instanceof PaintingCanvasNeeded ? { id, needsCanvas: true } : { id, error: error.message }));
});
// Loaded before the hooks saw anything: this worker and the hooks' own module.
const preloaded = [import.meta.url, new URL('tsx-test-hooks.ts', import.meta.url).href];
say({ sources: [...sources.keys()], modules: { imports, paintings: [...sourceUrls], preloaded } });
