// render-session.ts: one project bundled for rendering, and what every render command does with it. Node only.
//
// Each session bundles just its own project, so another project's missing captures can't break it.
//
// renderVideo (renderTransparentVideo, for a transparent format) is the one way the composition reaches a video file,
// writing the render's snapshot beside it: a render made any other way has no known timeline. Stills and frame files
// write none: they're working images a command reads, not renders anyone reviews.
//
// Every page opens in a watched browser (render-watch.ts); frames draw in chunks (render-chunks.ts), a video's streamed
// into its encodes as they draw. A pass only measuring frames or gathering sound draws no picture.
import { renderFrames, RenderInternals, selectComposition, type HeadlessBrowser, type OnArtifact } from '@remotion/renderer';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { getPriority, setPriority } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { VideoConfig } from 'remotion';
import { ManagedRuntime } from 'effect';
import { blockoutSlug, projectSlug, replaySlug } from './project-bundle.ts';
import { bundleStudioProject } from './studio-bundle.ts';
import { refuseProjectPaintingErrors } from './render-preflight.ts';
import { serveRenderDrawings } from './render-drawings.ts';
import { openRenderDrawings } from './render-drawings-resident.ts';
import { serveRenderPlacements, type RenderPlacements } from './render-placements.ts';
import { paintCacheNamespace, servePaintCache } from './render-paint-cache.ts';
import { serveRenderFrameSink, type RenderFrame } from './render-frame-sink.ts';
import { measuredRenderFrames, rawRenderFrameInput, renderFramesInOrder, renderStillsByFrame, renderStillsInto, type RenderStillImage } from './render-frame-writes.ts';
import { STUDIO_ROOT } from '#lib/platform/project/engine/studio-project.ts';
import { LibraryMediaServer, libraryMediaServerLayer } from '#lib/footage/library-media/engine/library-media-server.ts';
import { countVideoFrames, openFfmpegInput, runFfmpegAsync } from '#lib/platform/ffmpeg/engine/ffmpeg.ts';
import { placeRenderWithSnapshot, renderStagingPathOf } from './render-snapshot.ts';
import type { RenderSnapshot } from '../models/render-snapshot-model.ts';
import { renderInChunks } from './render-chunks.ts';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { openRenderLedger, type RenderLedger } from './render-ledger.ts';
import { traceClock } from '#lib/platform/trace/engine/trace-collector.ts';
import type { TraceDetail } from '#lib/platform/trace/models/trace-detail.ts';
import { renderVoiceOf } from '#lib/timing/voice/engine/voice-project.ts';
import { mixSoundClips } from '#lib/timing/sound/engine/sound-mix.ts';
import { REMOTION_SOUND_UNHEARD, renderSoundFileOf, soundClipReportSink } from './render-sound.ts';
import { RENDER_PAGE_OPTIONS } from '#lib/platform/browser/engine/render-browser.ts';
import { inWatchedRenderBrowser, watchedRenderFrames, type RenderWatch } from '#lib/platform/browser/engine/render-watch.ts';
import type { RenderDevice } from '#lib/platform/browser/models/render-device.ts';
import { releaseStudioGpuLease } from '#lib/platform/gpu/engine/gpu-lease.ts';
import type { MotionTracks } from '#lib/picture/measurement/models/motion-tracks.ts';
import type { BlockoutSoloProps, CompositionRenderSettings, PaintingValuesProp, ReplayProps, VideoProps } from '#lib/picture/video/models/composition-props.ts';
import { timelineFrameText, type TimelineReport } from '#lib/picture/video/models/timeline-report.ts';
import type { LensMode } from '#lib/picture/lens/models/lens-mode.ts';
import { readProjectTimelineReport } from './project-video.ts';

export type RenderSession = Awaited<ReturnType<typeof openRenderSession>>;

/** The timeline report's file name in out/check/. */
export const TIMELINE_REPORT_NAME = 'timeline.json';

/** The delivered soundtrack's codec: a mastered mix is muxed with it, and checked through the same encode. */
export const DELIVERY_AUDIO_CODEC = ['-c:a', 'aac', '-b:a', '192k'] as const;

/** How a video's picture is encoded from its frames: H.264 at `crf`, with x264's `preset`. */
export type VideoEncoding = { readonly crf: number; readonly preset: 'veryfast' | 'medium' | 'slow' };

/** A delivered video's encoding, and a remote whole video's, which stands in for it. */
export const DELIVERY_ENCODING: VideoEncoding = { crf: 18, preset: 'slow' };

/**
 * A slice's: the delivery's quality, encoded fast. A slice is watched in review for a minute and replaced by the next
 * full render, so its encode shouldn't cost what its drawing saved.
 */
export const SLICE_ENCODING: VideoEncoding = { crf: 18, preset: 'veryfast' };

/**
 * A video's sound: `none`; `own`, the composition's, muxed in when any plays; or `apart`, a wav handed to the render's
 * `approve` to master.
 */
export type VideoSound = 'none' | 'own' | 'apart';

/**
 * The most tabs Remotion opens at once: the cores it counts, the fewer of Node's count and nproc's. A cloud container
 * (remote-render) counts only the cores it reserves, though it bursts past them, so a video's renderWorkers or its
 * sound pass's default would be refused there.
 */
const RENDER_CORES = RenderInternals.resolveConcurrency('100%');

/**
 * Tabs a render runs at once, unless the command's --workers or the video's `renderWorkers` says otherwise. The tabs
 * share one GPU, so more don't draw faster: on a 10-core M1 Max the showcase delivered in the same time on 2, 3, 5 or
 * 9, and checked fastest on 3, while fewer left the machine's own apps far more of it.
 */
const DEFAULT_RENDER_WORKERS = Math.min(3, Math.max(1, RENDER_CORES - 1));

/**
 * Tabs a project that paints (its project.ts names styles) draws its picture in: one. Each tab solves its paint on a
 * device and cache of its own, so a second only repeats the first's solves on the same GPU.
 */
export const PAINTING_RENDER_WORKERS = 1;

/**
 * Browsers a render draws its frames in at once, a lane of chunks each (render-chunks.ts). A painted video draws in
 * one tab a browser (PAINTING_RENDER_WORKERS), so a second browser is its only parallel drawing: lake dawn-to-dusk,
 * warm, 38.1 s in one, 27.1 s in two.
 */
const RENDER_BROWSERS = 2;

/**
 * Tabs a browser on the CPU draws in: one. SwiftShader compiles every tab's shaders on its browser's one GPU process,
 * so a second tab waits out the first's seconds of compiling, and two tabs drew 31 couch frames slower than one.
 */
const CPU_RENDER_WORKERS = 1;

/**
 * The fewest frames a lane of CPU browsers is given. Each browser compiles its shaders in a GPU process of its own, so
 * lanes start in parallel; a lane's cold start is ~7 s and its frames ~150 ms each, so a lane under ~12 frames saves
 * less than another browser's start costs the machine.
 */
const CPU_LANE_MIN_FRAMES = 12;

/**
 * The niceness a render runs at, which its browsers and ffmpeg inherit: the machine's own apps come first, and a
 * render on an otherwise idle machine loses nothing.
 */
const RENDER_NICENESS = 10;

// Yielding the CPU is a courtesy to the other agents on the machine. A sandbox (Codex's) can refuse even lowering
// one's own priority; the render still runs then, just at its parent's priority.
function yieldRenderPriority() {
  try {
    setPriority(RENDER_NICENESS);
  } catch (error) {
    // Node reports a denied setPriority as ERR_SYSTEM_ERROR, with the errno's name only under `info.code`.
    const info: unknown = error instanceof Error && 'info' in error ? error.info : undefined;
    const errno = info instanceof Object && 'code' in info ? info.code : undefined;
    if (errno !== 'EPERM' && errno !== 'EACCES') throw error;
  }
}

/** A concat list of `files`, for ffmpeg's concat demuxer. */
export const concatList = (files: readonly string[]) => files.map((file) => `file '${file.replaceAll("'", "'\\''")}'`).join('\n');

/** ffmpeg's arguments encoding a picture to H.264 as `encoding` says. */
const h264Args = (encoding: VideoEncoding) => ['-c:v', 'libx264', '-crf', String(encoding.crf), '-preset', encoding.preset, '-pix_fmt', 'yuv420p'];

/** The lossless frames concat list `list` names, encoded as `encoding` says to H.264 at `out`, silent. */
export function encodeLosslessList(list: string, out: string, encoding: VideoEncoding): Promise<void> {
  return runFfmpegAsync(['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, ...h264Args(encoding), '-movflags', '+faststart', out]);
}

/** The H.264 pieces concat list `list` names, joined as they are into one file at `out`. */
const joinEncodedList = (list: string, out: string) => runFfmpegAsync(['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out]);

/**
 * `picture`, `frames` long at `fps`, at `out` with `soundtrack` under it, encoded for delivery. The sound is padded past
 * the picture and cut half a frame after it, so the last frame keeps its sound and the file is the picture's length.
 */
export function muxDeliveredSound(picture: string, soundtrack: string, out: string, { frames, fps }: { frames: number; fps: number }): Promise<void> {
  return runFfmpegAsync(['-y', '-v', 'error', '-i', picture, '-i', soundtrack, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', ...DELIVERY_AUDIO_CODEC, '-af', 'apad',
    '-t', String((frames + 0.5) / fps), '-movflags', '+faststart', out]);
}

/**
 * How frames are drawn: of `inputProps`, in `compose`'s composition (the video's unless given), `width` px wide (the
 * composition's unless given), in `tabs` (workersFor's unless given); each drawn told to `onFrame`, its artifacts to
 * `onArtifact`, every console line its pages log to `onPageLine`, and each frame the pages send to `take`. Without
 * `take`, the pages send none: a pass that measures.
 */
type FrameDraw = {
  readonly width?: number; readonly tabs?: number; readonly onFrame?: (frame: number) => void; readonly onArtifact?: OnArtifact;
  readonly onPageLine?: (text: string) => void;
  readonly take?: (frame: RenderFrame) => Promise<void>;
} & (
  | { readonly inputProps: VideoProps }
  // Another composition, selected by `compose`, names its tabs: workersFor reads the video's props.
  | { readonly inputProps: ReplayProps | BlockoutSoloProps; readonly compose: (browser: HeadlessBrowser) => Promise<VideoConfig>; readonly tabs: number }
);

/** The lossless chunks `list` names, copied whole into one file at `out`, with its snapshot. */
async function keepLossless(list: string, out: string, made: Pick<RenderSnapshot, 'frames' | 'started' | 'captions' | 'timeline' | 'clock' | 'voice' | 'gpu' | 'glitchCheck'>) {
  const staged = renderStagingPathOf(out);
  await runFfmpegAsync(['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', staged]);
  placeRenderWithSnapshot(staged, out, made);
}

/**
 * `project`'s paintings placed once, in workers beside its check, its bundle and the browsers' start, and served to its
 * pages (render-placements.ts), or null when it paints none: recorded in `ledger`'s trace when placed, any source left
 * to the pages said why.
 */
async function placeRenderPaintings(project: string, { trace }: RenderLedger, paintingValues?: PaintingValuesProp): Promise<RenderPlacements | null> {
  const start = traceClock(), served = await serveRenderPlacements(project, { ...(paintingValues && { paintingValues }) });
  void served?.placed.then(({ placements, bytes, skipped }) => {
    trace.record('placing paintings', { start, end: traceClock(), attributes: { placements: { value: placements, unit: 'placements' }, bytes: { value: bytes, unit: 'B' } } });
    for (const line of skipped) process.stderr.write(`  left to each page to place: ${line}\n`);
    return skipped.length;
  }, (error: Error) => process.stderr.write(`  placing the paintings in Node failed: ${error.message}\n`));
  return served;
}

/**
 * `workers` overrides the video's `renderWorkers` and the default tabs (--workers); `lens`, how every render draws the
 * lens (--lens); `paintingValues`, what its paintings are painted at over the scenes' values (`studio look --set`);
 * `traceDetail`, the frames its renders trace in detail (--trace). `ledger`: one the command opened already (`studio
 * render`, for its history). `device`: the GPU unless given.
 */
export async function openRenderSession(project: string, { workers, lens = 'fast', paintingValues, traceDetail, ledger: opened, device = 'gpu', drawings: drawingsFrom = 'own' }: {
  workers?: number; lens?: LensMode; paintingValues?: PaintingValuesProp; traceDetail?: TraceDetail; ledger?: RenderLedger; device?: RenderDevice;
  /** `resident`: a command's, sharing the checkout's resident pool; a test or tool's own leaves none running after it. */
  drawings?: 'resident' | 'own';
} = {}) {
  if (workers !== undefined && !(Number.isInteger(workers) && workers > 0)) throw new Error(`--workers is ${workers}: give a whole number above 0`);
  // Only ever lower: raising a process's priority back takes root.
  if (getPriority() < RENDER_NICENESS) yieldRenderPriority();
  const ledger = opened ?? await openRenderLedger(project), { started, clock, paints, trace, recordGpuWait } = ledger;
  // Placed beside the check: a render the check refuses exits, its workers with it.
  const placing = placeRenderPaintings(project, ledger, paintingValues);
  // Its workers load the video beside the check and the bundle, as the placements' do.
  const preparing = paints ? (drawingsFrom === 'resident' ? openRenderDrawings : serveRenderDrawings)(project, { trace, ...(paintingValues && { paintingValues }) }) : null;
  // Opened beside the check too: naming its namespace reads the studio's code.
  const caching = paints ? trace.run('paint cache', async () => servePaintCache({ namespace: await paintCacheNamespace(STUDIO_ROOT) })) : null;
  const checking = traceClock();
  const paintings = await refuseProjectPaintingErrors(project);
  if (paintings) trace.record(`${paintings} ${paintings === 1 ? 'painting' : 'paintings'} checked`, { start: checking, end: traceClock() });
  // The library's media server lives as long as the process, as the frame sink and the others do: none of them keeps
  // the process alive, decoders included, and a session is never closed.
  const libraryMediaRuntime = ManagedRuntime.make(libraryMediaServerLayer);
  const placements = await placing, paintCache = await caching, frameSink = await serveRenderFrameSink(), libraryMedia = await libraryMediaRuntime.runPromise(LibraryMediaServer.useSync(({ url }) => url));
  const serveUrl = await trace.run('bundle', () => bundleStudioProject(project)), soundFileOf = renderSoundFileOf({ bundle: serveUrl, libraryMedia });
  // Awaited past the bundle: a resident pool started now listens in about the time the bundle's check takes.
  const drawings = await preparing;
  const props = (p: Partial<VideoProps> = {}): VideoProps => ({
    captions: false, probe: false, blockouts: false, lens, libraryMedia, ...(paintingValues && { paintingValues }), ...(traceDetail && { traceDetail }), ...(placements && { stampPlacements: placements.url }), ...(drawings && { drawings: drawings.url }),
    ...(paintCache && { paintCache: paintCache.url }), ...p,
  });
  /** How chunked passes lay their frames over browsers: on the CPU, shorter lanes (CPU_LANE_MIN_FRAMES). */
  const lanes = { browsers: RENDER_BROWSERS, device, ...(device === 'cpu' && { laneMinFrames: CPU_LANE_MIN_FRAMES }) };
  const selectVideo = (inputProps: VideoProps, browser: HeadlessBrowser) => selectComposition({ ...RENDER_PAGE_OPTIONS, serveUrl, id: projectSlug(project), inputProps, puppeteerInstance: browser });
  /** The video's composition with `inputProps`, selected in `browser`, or in a watched one of its own, under the GPU lease. */
  async function compositionFor(inputProps: VideoProps, browser?: HeadlessBrowser): Promise<VideoConfig> {
    if (browser) return selectVideo(inputProps, browser);
    const start = traceClock();
    const { result, waited } = await inWatchedRenderBrowser((own) => selectVideo(inputProps, own), { pass: 'composition', device });
    recordGpuWait(waited, { start, parent: null });
    return result;
  }

  /**
   * Tabs for a render of `composition` with `inputProps`: the session's `workers`, else CPU_RENDER_WORKERS for a picture on the CPU,
   * else the video's `renderWorkers`, else PAINTING_RENDER_WORKERS for a painting project's picture, else the default;
   * never more than RENDER_CORES.
   */
  function workersFor(composition: VideoConfig, { picture = true }: Partial<VideoProps> = {}): number {
    if (device === 'cpu' && picture) return Math.min(RENDER_CORES, workers ?? CPU_RENDER_WORKERS);
    const { renderWorkers } = composition.defaultProps as CompositionRenderSettings;
    if (renderWorkers !== undefined && !(Number.isInteger(renderWorkers) && renderWorkers > 0)) {
      throw new Error(`the video's renderWorkers is ${renderWorkers}: give a whole number above 0`);
    }
    return Math.min(RENDER_CORES, workers ?? renderWorkers ?? (paints && picture ? PAINTING_RENDER_WORKERS : DEFAULT_RENDER_WORKERS));
  }

  /**
   * Renders in a watched browser of its own (render-watch.ts), `pass` naming it, recording the pass's span with the GPU
   * backends it had and the tabs `render` says it used, and under it any wait for the GPU lease.
   */
  async function inBrowser<T>(pass: string, render: (browser: HeadlessBrowser, watch: RenderWatch) => Promise<{ result: T; workers?: number }>): Promise<T> {
    return trace.run(pass, async (span) => {
      const start = traceClock();
      const { result: { result, workers: used }, gpu, waited } = await inWatchedRenderBrowser(render, { pass, trace: { trace, parent: span.id, name: pass }, device });
      recordGpuWait(waited, { start, parent: span });
      span.end({ ...(used !== undefined && { workers: { value: used, unit: 'tabs' } }), gpu });
      return result;
    });
  }

  /**
   * `frames` drawn as `draw` says by one renderFrames call in `browser`, under `watch`, its pages sending each frame to
   * a route of the session's frame sink of its own. Remotion seeks and waits out each frame and screenshots none.
   * Returns the tabs it drew in at once, and whether any frame played sound.
   */
  async function drawFrames(browser: HeadlessBrowser, watch: RenderWatch, frames: readonly number[], draw: FrameDraw): Promise<{ concurrency: number; heard: boolean }> {
    const { width, onFrame, onArtifact, onPageLine, take } = draw;
    const compose = 'compose' in draw ? draw.compose : (b: HeadlessBrowser) => selectVideo(draw.inputProps, b);
    // Reduced, not spread: a whole long video's frames are too many arguments for Math.max.
    const route = take ? frameSink.open(take) : null, drawn = { ...draw.inputProps, drawUntil: frames.reduce((a, b) => Math.max(a, b), 0) };
    if (frames.length && (!('picture' in draw.inputProps) || draw.inputProps.picture !== false)) drawings?.expect(frames[0]);
    const inputProps = route ? { ...drawn, frameSink: route.url } : drawn;
    try {
      const composition = await (watch.trace ? trace.run('composition select', () => compose(browser), { parent: watch.trace.parent }) : compose(browser)), concurrency = Math.min('compose' in draw ? draw.tabs : (draw.tabs ?? workersFor(composition, draw.inputProps)), frames.length);
      const { assetsInfo } = await renderFrames({
        ...RENDER_PAGE_OPTIONS, ...watchedRenderFrames(onPageLine ? { ...watch, onBrowserLog: (log) => {
          onPageLine(log.text);
          watch.onBrowserLog(log);
        } } : watch, onFrame), imageFormat: 'none', ...(onArtifact && { onArtifact }), composition, serveUrl,
        puppeteerInstance: browser, inputProps, outputDir: null, frames: [...frames], concurrency, scale: (width ?? composition.width) / composition.width, onStart: () => {},
      });
      await route?.awaitFramesTaken(frames);
      return { concurrency, heard: assetsInfo.assets.some(({ audioAndVideoAssets, inlineAudioAssets }) => audioAndVideoAssets.length + inlineAudioAssets.length > 0) };
    } finally {
      route?.close();
      await drawings?.recordSpans();
    }
  }

  /**
   * Frame `frame` as a failed render names it, by its scene in `timeline`. Read only when a frame fails for good, and
   * when not given; a timeline that can't be read then leaves the frame bare rather than hiding why it failed.
   */
  async function describeRenderFrame(frame: number, timeline?: TimelineReport): Promise<string> {
    const read = timeline ?? await readTimeline().catch(() => null);
    return read ? timelineFrameText(read, frame) : `frame ${frame}`;
  }

  /**
   * `frames` drawn chunk by chunk (render-chunks.ts) as `draw` says; a frame that fails is named by its scene in
   * `timeline` (read then, when not given). Records the pass's span, each chunk's under it; returns the GPU, and
   * whether any frame played sound.
   */
  async function drawChunks(pass: string, frames: readonly number[], draw: FrameDraw, { timeline }: { timeline?: TimelineReport } = {}): Promise<{ gpu: string; heard: boolean }> {
    return trace.run(pass, async (span) => {
      let used = 0;
      const { gpu, drawn } = await renderInChunks<{ heard: boolean }>(frames, async (browser, piece, watch) => {
        const { concurrency, heard } = await drawFrames(browser, watch, piece, draw);
        used = Math.max(used, concurrency);
        return { heard };
      }, {
        ...lanes, describeFrame: (frame) => describeRenderFrame(frame, timeline), spans: { trace, parent: span },
      });
      span.end({ workers: { value: used, unit: 'tabs' }, gpu, frames: { value: frames.length, unit: 'frames' } });
      return { gpu, heard: drawn.some(({ result }) => result.heard) };
    });
  }

  /**
   * Frames `from`–`end` (exclusive) of `timeline`, `width` px wide (the video's unless given), drawn chunk by chunk and
   * streamed in order into packings in `dir`: FFV1 (alpha when `alpha`) when `lossless`, H.264 given an `encoding`. A
   * piece encodes as the next draws. Returns each packing's concat list (or null), the GPU, and whether sound played.
   */
  async function drawPacked(pass: string, { from, end }: RenderSnapshot['frames'], { inputProps, dir, timeline, width, lossless, alpha = false, encoding, onProgress, onArtifact, onPageLine }: {
    inputProps: VideoProps; dir: string; timeline: TimelineReport; width?: number; lossless: boolean; alpha?: boolean; encoding?: VideoEncoding;
    onProgress?: (p: { progress: number }) => void; onArtifact?: OnArtifact; onPageLine?: (text: string) => void;
  }): Promise<{ lossless: string | null; encoded: string | null; gpu: string; heard: boolean }> {
    const frames = Array.from({ length: end - from }, (_, i) => from + i), seen = new Set<number>(), measured = measuredRenderFrames();
    mkdirSync(dir, { recursive: true });
    const size = width === undefined ? timeline : { width, height: Math.round((timeline.height * width) / timeline.width) };
    const input = ['-y', '-v', 'error', ...rawRenderFrameInput(size, timeline.fps)];
    return trace.run(pass, async (span) => {
      let used = 0;
      const { gpu, drawn } = await renderInChunks<{ heard: boolean; files: { kept: string | null; encoded: string | null }; finish: () => Promise<void> }>(frames, async (browser, piece, watch) => {
        const files = { kept: lossless ? join(dir, `chunk-${piece[0]}.mkv`) : null, encoded: encoding ? join(dir, `chunk-${piece[0]}.mp4`) : null };
        const packings = [
          ...(files.kept ? [openFfmpegInput([...input, '-c:v', 'ffv1', '-level', '3', '-slices', '16', '-pix_fmt', alpha ? 'bgra' : 'bgr0', files.kept])] : []),
          ...(files.encoded && encoding ? [openFfmpegInput([...input, ...h264Args(encoding), files.encoded])] : []),
        ];
        const { take, next } = renderFramesInOrder(piece[0], size, async (rgba) => void (await Promise.all(packings.map((packing) => packing.write(rgba)))));
        try {
          const { concurrency, heard } = await drawFrames(browser, watch, piece, {
            inputProps, ...(width !== undefined && { width }), ...(onArtifact && { onArtifact }), ...(onPageLine && { onPageLine }), take: alpha ? take : measured.take(take),
            onFrame: (frame) => onProgress?.({ progress: seen.add(frame).size / frames.length }),
          });
          if (next() !== piece.at(-1)! + 1) throw new Error(`${pass}: frames ${piece[0]}–${piece.at(-1)} drew, but only up to ${next() - 1} reached their encodes`);
          used = Math.max(used, concurrency);
          return { heard, files, finish: async () => void (await Promise.all(packings.map((packing) => packing.finish()))) };
        } catch (error) {
          for (const packing of packings) packing.abandon();
          throw error;
        }
      }, {
        take: (_piece, { finish }) => finish(), ...lanes, describeFrame: (frame) => describeRenderFrame(frame, timeline), spans: { trace, parent: span },
      });
      span.end({ workers: { value: used, unit: 'tabs' }, gpu, frames: { value: frames.length, unit: 'frames' } });
      // A transparent video's clear pixels are its design, so only an opaque one is held to having none blank.
      if (!alpha) measured.assertNoGlitches(pass, { from, end }, timeline);
      const listOf = (files: readonly string[], name: string) => {
        const list = join(dir, name);
        writeFileSync(list, concatList(files));
        return list;
      };
      const filesOf = (which: 'kept' | 'encoded') => drawn.flatMap(({ result: { files } }) => (files[which] ? [files[which]] : []));
      return { lossless: lossless ? listOf(filesOf('kept'), 'kept.txt') : null, encoded: encoding ? listOf(filesOf('encoded'), 'encoded.txt') : null, gpu, heard: drawn.some(({ result }) => result.heard) };
    });
  }

  /**
   * Renders chosen frames as JPEGs `w` wide (the video's own width unless given) into `dir`, a new or empty folder the
   * caller owns, in `tabs` at once (the render's, unless given); returns each frame's file. Repeats are rendered once.
   * `lossless` writes PNGs, for comparing frames: JPEG can round a ±1 difference away.
   */
  async function renderStills(dir: string, wanted: number[], { w, captions = false, tabs, lossless, inputProps = props({ captions }) }: { w?: number; captions?: boolean; tabs?: number; lossless?: boolean; inputProps?: VideoProps } = {}) {
    const frames = [...new Set(wanted)];
    await drawChunks('stills', frames, {
      inputProps, take: renderStillsInto(dir, lossless ? 'png' : 'jpeg'), ...(w !== undefined && { width: w }), ...(tabs !== undefined && { tabs }),
    });
    const fileFor = renderStillsByFrame(dir);
    const missing = frames.filter((frame) => !fileFor(frame));
    if (missing.length) throw new Error(`rendered ${frames.length - missing.length} of ${frames.length} stills: none of frame ${missing.join(', ')}`);
    return { fileFor };
  }

  /**
   * Renders the video's frames in `order`, one after another in a single tab and browser, so each has the history it's
   * given, into `dir`, a new or empty folder the caller owns, as PNGs, to compare with stills rendered `lossless`.
   * `fileFor(i)` is the render of order[i].
   */
  async function renderReplay(dir: string, order: number[]) {
    const inputProps: ReplayProps = { ...props(), order }, indices = order.map((_, i) => i);
    await inBrowser('replay', async (browser, watch) => {
      const { concurrency } = await drawFrames(browser, watch, indices, {
        inputProps, take: renderStillsInto(dir, 'png'), tabs: 1,
        compose: (b) => selectComposition({ ...RENDER_PAGE_OPTIONS, serveUrl, puppeteerInstance: b, id: replaySlug(project), inputProps }),
      });
      return { result: undefined, workers: concurrency };
    });
    return { fileFor: renderStillsByFrame(dir) };
  }

  /**
   * Renders `frames` with no picture, only to collect the artifacts they emit (a probe's measurements on every
   * frame), into `onArtifact`. Drawing nothing, it runs in one browser.
   */
  function measureFrames(pass: string, frames: number[], inputProps: VideoProps, onArtifact: OnArtifact) {
    return inBrowser(pass, async (browser, watch) => {
      const { concurrency } = await drawFrames(browser, watch, frames, { inputProps: { ...inputProps, picture: false }, onArtifact });
      return { result: undefined, workers: concurrency };
    });
  }

  /** The timeline as the composition lays it out, built in Node from the project's video.tsx once a session. */
  let timelineRead: Promise<TimelineReport> | undefined;
  function readTimeline(): Promise<TimelineReport> {
    timelineRead ??= trace.run('timeline', () => readProjectTimelineReport(project));
    return timelineRead;
  }

  /**
   * The video, or `frames` of it, as H.264 at `out` encoded as `encoding` says, `width` px wide (the video's unless
   * given), with its snapshot. `approve` runs after the picture renders, before `out` is written: it may refuse by
   * throwing, and returns a `soundtrack` wav to mux in and any `motion` it measured.
   */
  async function renderVideo({ out, frames, sound, encoding, width, timeline: given, approve, inputProps = props(), onProgress, onArtifact, onPageLine }: {
    out: string; frames?: RenderSnapshot['frames']; sound: VideoSound; encoding: VideoEncoding; width?: number; timeline?: TimelineReport; inputProps?: VideoProps;
    approve?: (rendered: { sound?: string }) => Promise<{ soundtrack?: string; motion?: MotionTracks }>;
    onProgress?: (p: { progress: number }) => void; onArtifact?: OnArtifact; onPageLine?: (text: string) => void;
  }): Promise<string> {
    const timeline = given ?? await readTimeline(), span = frames ?? { from: 0, end: timeline.durationInFrames };
    const name = basename(out), count = span.end - span.from;
    mkdirSync(dirname(out), { recursive: true });
    return withStudioTemp('video', async (tmp) => {
      const soundOf = { out: join(tmp, 'sound.wav'), inputProps, frames: span, timeline };
      // Sound is gathered as the frames draw; caught now, so a failure meanwhile isn't unhandled.
      const apart = sound === 'apart' ? renderAudio(soundOf) : null, own = sound === 'own' ? gatherSound(soundOf) : null;
      for (const gathering of [apart, own]) gathering?.catch(() => {});
      const drawn = await drawPacked(`${name} frames`, span, {
        inputProps, dir: tmp, timeline, ...(width !== undefined && { width }), lossless: false, encoding, ...(onProgress && { onProgress }), ...(onArtifact && { onArtifact }), ...(onPageLine && { onPageLine }),
      });
      const picture = join(tmp, name);
      // SAFETY: drawPacked lists what it encoded when given an encoding, as here.
      await trace.run(`${name} join`, () => joinEncodedList(drawn.encoded!, picture));
      const encoded = countVideoFrames(picture);
      if (encoded !== count) throw new Error(`${name} encoded ${encoded} frames of the ${count} drawn`);
      if (drawn.heard) throw new Error(REMOTION_SOUND_UNHEARD);
      const wav = (await apart) ?? (await own) ?? undefined;
      const { soundtrack, motion } = (await approve?.({ ...(sound === 'apart' && { sound: wav }) })) ?? {};
      const track = soundtrack ?? (sound === 'own' ? wav : undefined);
      const staged = renderStagingPathOf(out);
      if (track) await trace.run(`${name} mux`, () => muxDeliveredSound(picture, track, staged, { frames: count, fps: timeline.fps }));
      else copyFileSync(picture, staged);
      placeRenderWithSnapshot(staged, out, { frames: span, started, captions: inputProps.captions, timeline, clock, voice: renderVoiceOf(project), gpu: drawn.gpu, glitchCheck: 'whole', ...(motion && { motion }) });
      return out;
    });
  }

  /**
   * `frames` of the video kept lossless at `out` (FFV1), with its snapshot, and nothing encoded: a remote render's
   * piece, which the machine that asked for it encodes.
   */
  async function renderLosslessVideo({ out, frames, timeline, onProgress }: {
    out: string; frames: RenderSnapshot['frames']; timeline: TimelineReport; onProgress?: (p: { progress: number }) => void;
  }): Promise<string> {
    mkdirSync(dirname(out), { recursive: true });
    return withStudioTemp('lossless', async (tmp) => {
      const inputProps = props();
      const drawn = await drawPacked(`${basename(out)} frames`, frames, { inputProps, dir: tmp, timeline, lossless: true, ...(onProgress && { onProgress }) });
      // SAFETY: drawn lossless, as asked just above.
      await keepLossless(drawn.lossless!, out, { frames, started, captions: inputProps.captions, timeline, clock, voice: renderVoiceOf(project), gpu: drawn.gpu, glitchCheck: 'whole' });
      return out;
    });
  }

  /**
   * A transparent video with its alpha, silent, each file with its snapshot: VP9 in WebM at `webm` for Chrome and
   * Firefox, and HEVC with alpha through VideoToolbox (macOS only) at `mov` for Safari, which plays no VP9 alpha.
   * `approve` is renderVideo's, called once the frames are drawn and before either encode.
   */
  async function renderTransparentVideo({ webm, mov, timeline, inputProps = props(), onArtifact, approve, onProgress }: {
    webm: string; mov: string; timeline: TimelineReport; inputProps?: VideoProps; onArtifact?: OnArtifact;
    approve?: () => Promise<{ motion?: MotionTracks }>; onProgress?: (p: { progress: number }) => void;
  }): Promise<string[]> {
    // A second of 1080p frames is a few hundred MB, so they go even when the render or an encode fails.
    await withStudioTemp('alpha', async (tmp) => {
      const { lossless: list, gpu } = await drawPacked(`${basename(webm)} frames`, { from: 0, end: timeline.durationInFrames }, {
        inputProps, dir: tmp, timeline, lossless: true, alpha: true, ...(onProgress && { onProgress }), ...(onArtifact && { onArtifact }),
      });
      const { motion } = (await approve?.()) ?? {};
      // SAFETY: drawn lossless, as asked just above.
      const frames = ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list!];
      // Tagged on the frames, which is what the encoders read: -color_primaries and the like are overridden by them. An
      // untagged HEVC's colours shift in AVFoundation, Safari's decoder.
      const bt709 = 'setparams=color_primaries=bt709:color_trc=bt709';
      const staged = { webm: renderStagingPathOf(webm), mov: renderStagingPathOf(mov) };
      await trace.run(`${basename(webm)} and ${basename(mov)} encode`, () => Promise.all([
        runFfmpegAsync([...frames, '-vf', `scale=out_color_matrix=bt709,format=yuva420p,${bt709}:colorspace=bt709`, '-c:v', 'libvpx-vp9', '-crf', '18',
          '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '2', staged.webm]),
        // hvc1, not hev1, or Safari won't play it. Chromium's PNGs are straight alpha, but AVFoundation reads HEVC's as
        // premultiplied (a translucent colour brighter than its alpha comes out white), so it's premultiplied here, and
        // VP9's isn't. VideoToolbox converts to YUV itself, so the matrix is an encoder option.
        runFfmpegAsync([...frames, '-vf', `format=bgra,premultiply=inplace=1,${bt709}`, '-c:v', 'hevc_videotoolbox', '-pix_fmt', 'bgra', '-colorspace', 'bt709', '-q:v', '70', '-alpha_quality', '0.9',
          '-tag:v', 'hvc1', '-movflags', '+faststart', staged.mov]),
      ]));
      for (const out of [webm, mov]) placeRenderWithSnapshot(renderStagingPathOf(out), out, { frames: { from: 0, end: timeline.durationInFrames }, started, captions: inputProps.captions, timeline, clock, voice: renderVoiceOf(project), gpu, glitchCheck: 'transparent', ...(motion && { motion }) });
    });
    return [webm, mov];
  }

  /**
   * The video's sound alone, or `frames` of it, as a float wav at `out`, or null when it plays none. Frames from the
   * start to `frames`' end are walked for their clips, so a sound ringing into `frames` is heard, but not one
   * a later scene places before its own start. The clips are mixed at the sample rate (sound-mix.ts).
   */
  async function gatherSound({ out, inputProps = props(), frames, timeline: given }: { out: string; inputProps?: VideoProps; frames?: RenderSnapshot['frames']; timeline?: Pick<TimelineReport,'fps' | 'durationInFrames'> }): Promise<string | null> {
    const timeline = given ?? await readTimeline(), sink = soundClipReportSink();
    const { from, end } = frames ?? { from: 0, end: timeline.durationInFrames };
    await inBrowser('sound', async (browser, watch) => {
      const { concurrency, heard } = await drawFrames(browser, watch, [...Array(end).keys()], { inputProps: { ...inputProps, picture: false, soundClips: true }, onArtifact: sink.onArtifact });
      if (heard) throw new Error(REMOTION_SOUND_UNHEARD);
      return { result: undefined, workers: concurrency };
    });
    const clips = sink.placed(timeline.fps, end);
    if (!clips.length) return null;
    await trace.run('sound mix', () => mixSoundClips(clips, { from: from / timeline.fps, seconds: (end - from) / timeline.fps, out, fileOf: soundFileOf }));
    return out;
  }

  /** The video's sound, as gatherSound, or a silent wav for one that plays none, which mastering refuses. */
  async function renderAudio(sound: { out: string; inputProps?: VideoProps; frames?: RenderSnapshot['frames']; timeline?: Pick<TimelineReport,'fps' | 'durationInFrames'> }): Promise<string> {
    if (!(await gatherSound(sound))) await mixSoundClips([], { from: 0, seconds: 1, out: sound.out, fileOf: soundFileOf });
    return sound.out;
  }

  /**
   * Scene `scene`'s blockout alone, `seconds` long (BlockoutSolo), as silent H.264 at `out`, its short side `shortSide`
   * px: the motion reference a paid video generation is sent.
   */
  async function renderBlockoutVideo({ out, scene, seconds, shortSide }: { out: string; scene: string; seconds: number; shortSide: number }): Promise<string> {
    const inputProps: BlockoutSoloProps = { scene, seconds };
    await inBrowser('blockout', async (browser, watch) => {
      const composition = await selectComposition({ ...RENDER_PAGE_OPTIONS, serveUrl, puppeteerInstance: browser, id: blockoutSlug(project), inputProps });
      const scale = shortSide / Math.min(composition.width, composition.height);
      const size = { width: Math.round(composition.width * scale), height: Math.round(composition.height * scale) };
      const encode = openFfmpegInput(['-y', '-v', 'error', ...rawRenderFrameInput(size, composition.fps), '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
      const { take, next } = renderFramesInOrder(0, size, (rgba) => encode.write(rgba));
      try {
        const { concurrency } = await drawFrames(browser, watch, Array.from({ length: composition.durationInFrames }, (_, i) => i), {
          inputProps, take, width: size.width, tabs: workersFor(composition), compose: async () => composition,
        });
        if (next() !== composition.durationInFrames) throw new Error(`the blockout drew ${composition.durationInFrames} frames, but only ${next()} reached its encode`);
        await encode.finish();
        return { result: undefined, workers: concurrency };
      } catch (error) {
        encode.abandon();
        throw error;
      }
    });
    return out;
  }

  /** The video's frames as `imageFormat` files in `outputDir`, each `f-<frame>`. */
  async function renderFrameFiles({ outputDir, imageFormat, inputProps = props() }: { outputDir: string; imageFormat: RenderStillImage; inputProps?: VideoProps }) {
    const timeline = await readTimeline();
    await drawChunks('frame files', Array.from({ length: timeline.durationInFrames }, (_, i) => i), { inputProps, take: renderStillsInto(outputDir, imageFormat) }, { timeline });
  }

  return {
    ...ledger, serveUrl, lens, props, compositionFor, workersFor, inBrowser, frameSink,
    renderStills, renderReplay, measureFrames, readTimeline, renderVideo, renderLosslessVideo, renderTransparentVideo, renderAudio, renderFrameFiles, renderBlockoutVideo,
    /**
     * Gives the GPU back to the queue before the command ends, for a stretch that doesn't draw (a paid generation's
     * minutes). A render after it queues again.
     */
    doneDrawing: releaseStudioGpuLease,
  };
}

/** Collects the artifacts a render emits, by name. */
export function artifactSink() {
  const files = new Map<string, string>();
  const onArtifact: OnArtifact = (a) => { files.set(a.filename, Buffer.from(a.content).toString('utf8')); };
  const json = <T,>(name: string): T => {
    const content = files.get(name);
    if (content === undefined) throw new Error(`no ${name} artifact`);
    return JSON.parse(content);
  };
  return { onArtifact, json, names: () => [...files.keys()] };
}
