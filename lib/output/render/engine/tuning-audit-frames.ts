import { basename, join } from 'node:path';
import sharp from 'sharp';
import { renderFrames, selectComposition } from '@remotion/renderer';
import { RENDER_PAGE_OPTIONS } from '#lib/platform/browser/engine/render-browser.ts';
import { watchedRenderFrames } from '#lib/platform/browser/engine/render-watch.ts';
import { runFfmpeg } from '#lib/platform/ffmpeg/engine/ffmpeg.ts';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import type { TuningSubject, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { openRenderSession } from './render-session.ts';

export type AuditReadback = {
  pictures(values: TuningValues, frames: number[]): Promise<ReadonlyMap<number, Buffer>>;
  sound(values: TuningValues, span: {from: number; end: number}, fps: number, frames: number): Promise<Buffer>;
};

/** Read the same composition, project media and mix the director will see and hear. Reuse one bundle and
 * browser for all candidate pictures. The browser's screenshot includes CSS, video, paint and 3D. */
export async function withAuditReadback<T>(project: string, subject: TuningSubject, inspect: (reader: AuditReadback) => Promise<T>) {
  const session = await openRenderSession(project, {workers: 1});
  const id = subject.kind === 'still' ? `still-${subject.design}-${subject.preset}-${subject.variant}` : basename(project);
  return session.inBrowser('tuning range sweep', async (browser, watch) => {
    const page = {...RENDER_PAGE_OPTIONS, serveUrl: session.serveUrl, puppeteerInstance: browser};
    const props = (values: TuningValues) => session.props({tuningSubject: subject, tuningValues: values});
    const compositions = new WeakMap<TuningValues, Awaited<ReturnType<typeof selectComposition>>>();
    const mixes = new WeakMap<TuningValues, Map<string, Buffer>>();
    const result = await inspect({
      async pictures(values, frames) {
        const inputProps = {...props(values), drawUntil: Math.max(...frames)};
        const composition = compositions.get(values) ?? await selectComposition({...page, id, inputProps: props(values), onBrowserLog: watch.onBrowserLog});
        compositions.set(values, composition);
        const pixels = new Map<number, Buffer>();
        const scale = Math.min(1, 640 / Math.max(composition.width, composition.height));
        await renderFrames({...page, ...watchedRenderFrames(watch), composition, inputProps,
          frames, scale, outputDir: null, imageFormat: 'png', concurrency: 1, onStart: () => {},
          async onFrameBuffer(png, f) {
            const rgb = await sharp(png).flatten({background: '#fff'}).removeAlpha().raw().toBuffer();
            pixels.set(f, rgb);
          },
        });
        return pixels;
      },
      async sound(values, span, fps, frames) {
        const takes = mixes.get(values) ?? new Map<string, Buffer>();
        const key = [span.from, span.end, fps, frames].join('/');
        const cached = takes.get(key);
        if (cached) return cached;
        const pcm = await withStudioTemp('tuning-audio', async dir => {
          const out = join(dir, 'mix.wav');
          await session.renderAudio({out, inputProps: props(values), frames: span, timeline: {fps, durationInFrames: frames}});
          return runFfmpeg(['-v', 'error', '-i', out, '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'],
            {maxBuffer: Math.ceil((span.end - span.from) / fps + 2) * 16000});
        });
        takes.set(key, pcm);
        mixes.set(values, takes);
        return pcm;
      },
    });
    return {result, workers: 1};
  });
}
