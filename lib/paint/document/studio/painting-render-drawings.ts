// painting-render-drawings.ts: the drawings a render's Node side prepares (lib/output/render/engine/render-
// drawings.ts), adopted by this page: painting() takes a prepared evaluation instead of making one, and its compiled
// selections are kept as this page's own, so a frame painting a new drawing neither evaluates nor compiles it. A page
// asks for what its frame needs now (`settled`) and for its next frames' drawings (`ahead`), fetched and unpacked
// while it paints.

import { logRenderPageWarning } from '#lib/platform/browser/studio/render-page-log.ts';
import { adoptPaintingSelection } from '../models/painting-document-compile.ts';
import type { PaintingBrushOf } from '../models/painting-deposit-compile.ts';
import {
  paintingDrawingKey, paintingSelectionAskOf, paintingSelectionAskOptions, unpackPaintingDrawing, type PaintingDrawingAsk, type PaintingDrawingPrepared,
  type PaintingDrawingsListed, type PaintingSelectionAsk,
} from '../models/painting-drawing-transfer.ts';
import type { PaintingSelectionCompileOptions } from '../models/painting-document-compile.ts';
import { paintingEvaluationsAwaited, setPaintingEvaluationsPrepared, type PaintingEvaluation, type PaintingEvaluationAsked } from '../models/painting-source.ts';

/** Drawings fetched ahead and not yet adopted: a page's next few, about 47 MB each for the oil card. */
const PAINTING_DRAWINGS_HELD = 4;

let origin: string | null = null, until: number | null = null;

/**
 * Where this page's render prepares its drawings (VideoProps' drawings), and the last frame it draws (drawUntil, null
 * unknown), set as the bundle loads.
 */
export function setPaintingRenderDrawingsServed(url: string, lastFrame: number | null): void {
  origin = url;
  until = lastFrame;
}

/** The last frame this page's render draws, as far as its shots ask for drawings ahead: null when unknown. */
export const paintingRenderDrawUntil = (): number | null => until;

/** A page's prepared drawings: how a shot awaits the drawings a frame reads, and asks for its next frames'. */
export type PaintingRenderDrawings = {
  /** `read`'s result once every drawing it asks painting() for is prepared and adopted. `read` must be synchronous and repeatable. */
  readonly settled: <T>(read: () => T) => Promise<T>;
  /** Asks for the drawings `read` would ask painting() for, without waiting: what a frame to come reads. */
  readonly ahead: (read: () => void) => void;
  /** Notes the selections a frame compiled of `evaluation`, which asks for its source's other drawings will ask compiled too. */
  readonly compiling: (evaluation: PaintingEvaluation, selections: readonly PaintingSelectionCompileOptions[]) => void;
};

/**
 * This page's prepared drawings, their brushes `brushOf`'s: null when its render prepares none (a still, the studio's
 * preview), or can't: then the page evaluates its own, slower but whole.
 */
export function paintingRenderDrawings(brushOf: PaintingBrushOf): Promise<PaintingRenderDrawings | null> {
  if (origin === null) return Promise.resolve(null);
  const from = origin;
  drawings ??= openPaintingRenderDrawings(from, brushOf).catch((error: Error) => {
    logRenderPageWarning(`the render's drawings couldn't be read, so this page prepares its own: ${error.message}`);
    return null;
  });
  return drawings;
}
let drawings: Promise<PaintingRenderDrawings | null> | null = null;

async function openPaintingRenderDrawings(from: string, brushOf: PaintingBrushOf): Promise<PaintingRenderDrawings> {
  const listed = await fetch(from);
  if (!listed.ok) throw new Error(`the render's drawings couldn't be listed (${listed.status}): ${await listed.text()}`);
  // SAFETY: render-drawings.ts lists what it serves as PaintingDrawingsListed.
  const { sources, selections: firstSelections } = await listed.json() as PaintingDrawingsListed;
  const served = new Set(sources);
  const fetched = new Map<string, Promise<{ readonly selections: readonly PaintingSelectionAsk[]; readonly prepared: PaintingDrawingPrepared } | null>>();
  const done = new Map<string, { readonly selections: readonly PaintingSelectionAsk[]; readonly prepared: PaintingDrawingPrepared }>();
  /** Drawings asked for and never adopted: a page reads them itself rather than ask again. */
  const unadoptable = new Set<string>();
  // Seeded with what the render's pages compiled the last time it started here, so the first ask matches what the
  // render prepared ahead of it; a frame compiling others replaces them.
  const selectionsOf = new Map<string, readonly PaintingSelectionAsk[]>(Object.entries(firstSelections));
  /** Drawings asked for ahead and not yet answered, by key: their asks, to hurry one a frame comes to want. */
  const askedAhead = new Map<string, PaintingDrawingAsk>();

  /** `asked`, fetched and unpacked once, behind every frame's ask when `ahead`; null when the render couldn't prepare it. */
  const fetchDrawing = (asked: PaintingEvaluationAsked, ahead: boolean) => {
    const key = paintingDrawingKey(asked.source, asked.values);
    let fetching = fetched.get(key);
    const queued = askedAhead.get(key);
    if (queued && !ahead) {
      // Asked ahead and wanted now: the render moves it before what other frames asked ahead.
      askedAhead.delete(key);
      void fetch(`${from}?hurry`, { method: 'POST', body: JSON.stringify(queued) }).catch(() => {});
    }
    if (!fetching) {
      const ask: PaintingDrawingAsk = { ...asked, selections: selectionsOf.get(asked.source) ?? [] };
      if (ahead) askedAhead.set(key, ask);
      fetching = (async () => {
        // Told why once; the page evaluates it itself, as it would with no render serving it: a failure here costs a
        // slower frame, never a failed one.
        const refused = (why: string) => {
          logRenderPageWarning(`the render couldn't prepare ${asked.source}, so this page does: ${why}`);
          unadoptable.add(key);
          return null;
        };
        const response = await fetch(ahead ? `${from}?ahead` : from, { method: 'POST', body: JSON.stringify(ask) }).catch((error: Error) => error);
        if (response instanceof Error) return refused(response.message);
        if (response.status === 204) {
          served.delete(asked.source);
          return null;
        }
        if (!response.ok) return refused(`${response.status}: ${await response.text()}`);
        askedAhead.delete(key);
        const entry = { selections: ask.selections, prepared: unpackPaintingDrawing(await response.arrayBuffer(), brushOf) };
        done.set(key, entry);
        for (const held of done.keys()) {
          if (done.size <= PAINTING_DRAWINGS_HELD) break;
          done.delete(held);
          fetched.delete(held);
        }
        return entry;
      })();
      fetched.set(key, fetching);
    }
    return fetching;
  };

  setPaintingEvaluationsPrepared({
    serves: (name, key) => served.has(name) && !unadoptable.has(`${name}\u0000${key}`),
    adopt: (name, values, key) => {
      const drawingKey = `${name}\u0000${key}`, entry = done.get(drawingKey);
      if (!entry) return undefined;
      done.delete(drawingKey);
      fetched.delete(drawingKey);
      const { prepared: { document, tree, warnings, compiled }, selections } = entry;
      const evaluation: PaintingEvaluation = { source: name, values, document, tree, warnings };
      for (const [i, selection] of selections.entries()) adoptPaintingSelection(evaluation, brushOf, paintingSelectionAskOptions(selection), compiled[i]);
      return evaluation;
    },
  });

  return {
    async settled<T>(read: () => T): Promise<T> {
      const awaited = new Set<string>();
      for (;;) {
        const tried = paintingEvaluationsAwaited(read);
        if ('result' in tried) return tried.result;
        const key = paintingDrawingKey(tried.asked.source, tried.asked.values);
        // A drawing fetched and asked for again wasn't adopted: the page evaluates it itself rather than ask forever.
        if (awaited.has(key)) unadoptable.add(key);
        awaited.add(key);
        // oxlint-disable-next-line no-await-in-loop -- a read asks for its next drawing only once its last is adopted
        await fetchDrawing(tried.asked, false);
      }
    },
    ahead(read) {
      let tried: ReturnType<typeof paintingEvaluationsAwaited>;
      try {
        tried = paintingEvaluationsAwaited(read, 'ahead');
      } catch {
        // A source failing at a frame to come fails that frame, which reports it; asking ahead only guesses.
        return;
      }
      if ('asked' in tried) void fetchDrawing(tried.asked, true);
    },
    compiling(evaluation, selections) {
      if (!served.has(evaluation.source)) return;
      const asked = selections.map(paintingSelectionAskOf);
      if (JSON.stringify(selectionsOf.get(evaluation.source)) === JSON.stringify(asked)) return;
      selectionsOf.set(evaluation.source, asked);
      // Told to the render too, which remembers them for the next render starting here.
      const told: PaintingDrawingAsk = { source: evaluation.source, values: evaluation.values, selections: asked };
      void fetch(`${from}?compiled`, { method: 'POST', body: JSON.stringify(told) }).catch(() => {});
    },
  };
}
