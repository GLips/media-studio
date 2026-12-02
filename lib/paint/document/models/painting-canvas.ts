// A factory runs synchronously in models. Its host supplies solved samples between successive runs.
import { stampRasterOf, type StampRaster } from '#lib/paint/painting/models/stamp-raster.ts';
import type { StampSampleGrid } from '#lib/paint/painting/models/stamp-region.ts';
import { paintingFirstDifference } from './painting-document-difference.ts';
import type { PaintingDocument } from './painting-document.ts';

export type PaintingCanvasRead = { readonly document: PaintingDocument; readonly grid: StampSampleGrid };
const sampledDocuments = new WeakSet<PaintingDocument>();
type PaintingFactory = (values: never) => PaintingDocument;
const sampledFactories = new WeakSet<PaintingFactory>();
let canvasReads = 0;

/** A factory's completed document, remembering whether it or a nested factory requested deposited paint. */
export function paintingSampledDocument(source: PaintingFactory, draw: () => PaintingDocument) {
  const before = canvasReads;
  try {
    const document = draw();
    if (before !== canvasReads || sampledFactories.has(source)) sampledDocuments.add(document);
    return document;
  } finally {
    if (before !== canvasReads) sampledFactories.add(source);
  }
}

export const paintingDocumentReadCanvas = (document: PaintingDocument) => sampledDocuments.has(document);

export type PaintingCanvasReader = (request: PaintingCanvasRead) => Promise<StampRaster>;

export class PaintingCanvasNeeded extends Error {
  readonly request: PaintingCanvasRead;
  constructor(request: PaintingCanvasRead) {
    super('This drawing reads its painted canvas. Evaluate it with a painting canvas reader.');
    this.request = request;
  }
}

type Drawing = { readonly source: object; readonly values: string; readonly site: string; calls: number; next: number };
type Sampled = { readonly source: object; readonly values: string; readonly site: string; readonly request: PaintingCanvasRead; readonly pass: number; readonly raster: StampRaster };
let scope: { answers: Sampled[]; drawing: Drawing } | undefined;

/** Scope reads to one pure factory and property set. A different drawing can never adopt its samples. */
export function onPaintingCanvasDrawing<T>(source: { readonly default: (values: never) => PaintingDocument } | ((drawing: never) => void), values: string, draw: () => T): T {
  if (!scope) return draw();
  const context = scope, outer = context.drawing;
  context.drawing = { source, values, site: `${outer.site}/${outer.calls++}`, calls: 0, next: 0 };
  try { return draw(); } finally { context.drawing = outer; }
}

/** Sample the deposited paint at the grid points, in straight sRGB and optical coverage. Clear samples have zero RGB. */
export function paintingCanvas(document: PaintingDocument, grid: StampSampleGrid): StampRaster {
  if (!Number.isSafeInteger(grid.rows) || !Number.isSafeInteger(grid.columns) || grid.rows <= 0 || grid.columns <= 0
    || !Number.isFinite(grid.cell) || grid.cell <= 0 || !Number.isFinite(grid.x0) || !Number.isFinite(grid.y0)) throw new Error('painting canvas needs a finite sample grid with positive dimensions and spacing');
  if (!document.layers.length) return stampRasterOf(grid);
  canvasReads++;
  const request = { document, grid };
  if (!scope) throw new PaintingCanvasNeeded(request);
  const { drawing, answers } = scope, pass = drawing.next++;
  // An inline factory can be a fresh object on replay. Its call site and equal prefix identify that read.
  const known = answers.find(entry => entry.values === drawing.values && entry.pass === pass
    && (entry.source === drawing.source || entry.site === drawing.site) && paintingFirstDifference(entry.request, request) === null);
  if (known) return known.raster;
  throw new DrawingCanvasNeeded(request, drawing, pass);
}

class DrawingCanvasNeeded extends PaintingCanvasNeeded {
  readonly drawing: Drawing;
  readonly pass: number;
  constructor(request: PaintingCanvasRead, drawing: Drawing, pass: number) { super(request); this.drawing = drawing; this.pass = pass; }
}

/** Re-run a pure factory or selection as its canvas reads settle. Samples belong to this evaluation, even when other drawings await the GPU. */
export async function withPaintingCanvases<T>(work: (run: <R>(read: () => R) => R) => T | Promise<T>, reader: PaintingCanvasReader): Promise<T> {
  const answers: Sampled[] = [];
  const run = <R>(read: () => R) => {
    const outer = scope;
    scope = { answers, drawing: { source: work, values: '', site: '', calls: 0, next: 0 } };
    try { return read(); } finally { scope = outer; }
  };
  for (;;) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- each pass chooses its next marks from the preceding solve
      return await work(run);
    } catch (error) {
      if (!(error instanceof DrawingCanvasNeeded)) throw error;
      // oxlint-disable-next-line no-await-in-loop -- the factory resumes only after this prefix has been measured
      answers.push({ request: error.request, site: error.drawing.site, source: error.drawing.source, values: error.drawing.values, pass: error.pass, raster: await reader(error.request) });
    }
  }
}
