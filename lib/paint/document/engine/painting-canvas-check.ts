// Pure source checks stay in Node. A source asking to see its paint uses one browser for all its reads.
import { fileURLToPath } from 'node:url';
import { withBrowserModulePage } from '#lib/platform/browser/engine/browser-module-page.ts';
import { STUDIO_STYLES_DIR } from '#lib/platform/project/engine/studio-project.ts';
import { packGraph, unpackGraph } from '#lib/platform/transfer/models/graph-transfer.ts';
import type { StampRaster } from '#lib/paint/painting/models/stamp-raster.ts';
import { PaintingCanvasNeeded, withPaintingCanvases } from '../models/painting-canvas.ts';
import { paintingCanvasPrefix } from '../models/painting-canvas-prefix.ts';
import { painting } from '../models/painting-source.ts';
import { readPaintingSourceStyles, paintingStylesBrushOf } from './painting-source-load.ts';

const entry = fileURLToPath(new URL('../studio/painting-canvas-page.ts', import.meta.url));
export async function checkWithPaintingCanvases<T>(check: () => T): Promise<T> {
  try { return check(); } catch (error) {
    if (!(error instanceof PaintingCanvasNeeded)) throw error;
  }
  return withBrowserModulePage({ entry, filesDir: STUDIO_STYLES_DIR }, call => withPaintingCanvases(run => run(check), async ({ document, grid }) => {
    const evaluation = painting({ default: () => document }), styles = await readPaintingSourceStyles([evaluation], 'reading a painting canvas');
    const prefix = paintingCanvasPrefix(evaluation, paintingStylesBrushOf(styles), grid);
    const encoded = Buffer.from(packGraph(prefix)).toString('base64');
    const packs = Object.fromEntries([...styles.values()].flatMap(style => Object.entries(style.packUrls)));
    const bytes = Uint8Array.from(Buffer.from(await call<string>('samplePaintingPrefix', encoded, packs), 'base64'));
    return unpackGraph<StampRaster>(bytes.buffer);
  }));
}
