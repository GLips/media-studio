// Browser half of sampling a prefix compiled by Node for a source check.
import { stampPaintPackAssetUrl, type StampPaintPackUrls } from '#lib/paint/brush-packs/models/stamp-paint-pack-urls.ts';
import { createStampPaintGpuOwner } from '#lib/paint/painting/studio/stamp-paint-gpu-owner.ts';
import { packGraph, unpackGraph } from '#lib/platform/transfer/models/graph-transfer.ts';
import type { PaintingCanvasPrefix } from '../models/painting-canvas-prefix.ts';
import { readPaintingCanvas } from './painting-canvas-reader.ts';

const urls: Record<string, string> = {};
const device = createStampPaintGpuOwner(asset => stampPaintPackAssetUrl(urls, asset));
async function samplePaintingPrefix(encoded: string, packs: StampPaintPackUrls) {
  Object.assign(urls, packs);
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const answer = await readPaintingCanvas(await device, unpackGraph<PaintingCanvasPrefix>(bytes.buffer));
  // SAFETY: the render browser implements Uint8Array.toBase64 ahead of the studio's TS library.
  return (new Uint8Array(packGraph(answer)) as Uint8Array & { toBase64(): string }).toBase64();
}
Object.assign(globalThis, { samplePaintingPrefix });
