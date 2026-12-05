// One request in the checkout that owns the composition. All of its paint workers, browser and local services
// have this process's lifetime. The web server never loads an authored project module.
import { renderFrames, selectComposition } from '@remotion/renderer';
import { basename } from 'node:path';
import { RENDER_PAGE_OPTIONS } from '#lib/platform/browser/engine/render-browser.ts';
import { watchedRenderFrames } from '#lib/platform/browser/engine/render-watch.ts';
import { rawRenderFrameInput } from './render-frame-writes.ts';
import { runFfmpeg } from '#lib/platform/ffmpeg/engine/ffmpeg.ts';
import { acquireStudioGpuLease, runAsStudioGpuJob } from '#lib/platform/gpu/engine/gpu-lease.ts';
import type { TuningFrameRequest } from '#lib/platform/tuning/models/tuning.ts';
import { exitStudioProcessOnSignals } from '#lib/platform/process/engine/studio-signal-exit.ts';
import { blockoutSlug } from './project-bundle.ts';
import { openRenderSession } from './render-session.ts';

function compositionId(project: string, subject: TuningFrameRequest['round']['subject']) {
  if (subject.kind === 'still') return `still-${subject.design}-${subject.preset}-${subject.variant}`;
  const id = subject.kind === 'blockout' ? blockoutSlug(project) : basename(project);
  if (subject.composition !== basename(project) && subject.composition !== id) {
    throw new Error(`Composition ${subject.composition} does not belong to ${basename(project)}`);
  }
  return id;
}

async function draw(project: string, { round: { subject }, values, frame }: TuningFrameRequest) {
  const id = compositionId(project, subject);
  const session = await openRenderSession(project, { workers: 1, lens: 'reference' });
  const scene = subject.kind === 'blockout' ? (await session.readTimeline()).scenes.find(s => s.id === subject.scene) : undefined;
  if (subject.kind === 'blockout' && !scene?.previs) throw new Error(`No blockout for scene ${subject.scene}`);
  // Slice B consumes tuningValues in both calculateMetadata and the selected component.
  const props = { ...session.props(), tuningSubject: subject, tuningValues: values, drawUntil: frame, ...(scene?.previs && { scene: scene.id, seconds: scene.previs.duration }) };
  return session.inBrowser('checked tuning frame', async (browser, watch) => {
    const page = { ...RENDER_PAGE_OPTIONS, serveUrl: session.serveUrl, puppeteerInstance: browser };
    const composition = await selectComposition({ ...page, id, inputProps: props, onBrowserLog: watch.onBrowserLog });
    if (!Number.isSafeInteger(frame) || frame < 0 || frame >= composition.durationInFrames) throw new Error(`Frame ${frame} is outside ${id}`);
    let png: Buffer | undefined;
    const route = session.frameSink.open(async (sent) => {
      if (sent.frame !== frame || sent.width !== composition.width || sent.height !== composition.height) throw new Error('Unexpected checked frame dimensions or time');
      png = runFfmpeg(['-v', 'error', ...rawRenderFrameInput(sent, 1), '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', '-'],
        { input: sent.rgba, maxBuffer: sent.rgba.length * 2 + 65536 });
    });
    try {
      await renderFrames({ ...page, ...watchedRenderFrames(watch), composition, inputProps: { ...props, frameSink: route.url },
        frames: [frame], concurrency: 1, scale: 1, outputDir: null, imageFormat: 'none', onStart: () => {} });
      await route.awaitFramesTaken([frame]);
      if (!png) throw new Error('Checked frame readback produced no PNG');
      return { result: png, workers: 1 };
    } finally {
      route.close();
    }
  });
}

async function runWorker({ project, request }: { project: string; request: TuningFrameRequest }) {
  try {
    const png = await runAsStudioGpuJob({ kind: 'interactive', command: `checked frame ${basename(project)} f${request.frame}` }, async () => {
      await acquireStudioGpuLease();
      process.send?.('drawing');
      return draw(project, request);
    });
    process.send?.(png, (error: Error | null) => process.exit(error ? 1 : 0));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}

exitStudioProcessOnSignals();
process.once('disconnect', () => process.exit(1));
process.once('message', (message: Parameters<typeof runWorker>[0]) => { void runWorker(message); });
