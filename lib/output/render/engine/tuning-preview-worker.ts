import { createHash } from 'node:crypto';
import { linkSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync, utimesSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { runAsStudioGpuJob } from '#lib/platform/gpu/engine/gpu-lease.ts';
import { exitStudioProcessOnSignals } from '#lib/platform/process/engine/studio-signal-exit.ts';
import { runFfmpegAsync } from '#lib/platform/ffmpeg/engine/ffmpeg.ts';
import { DEFAULT_VIDEO_FORMAT } from '#lib/picture/frame/models/frame.ts';
import type { Tuning, TuningJson } from '#lib/platform/tuning/models/tuning.ts';
import type { TuningPreviewRequest } from '../models/tuning-preview.ts';
import { openRenderLedger } from './render-ledger.ts';
import { openRenderSession } from './render-session.ts';
import { projectDirectoryEpoch } from './tuning-source-epoch.ts';

const hash = (data: TuningJson) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const missing = (error: unknown): error is NodeJS.ErrnoException => error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** Link a complete cached exposure into this job. Eviction in another job cannot affect its encode. */
function reuse(file: string, to: string) {
  try { linkSync(file, to); const now = new Date(); utimesSync(to, now, now); return true; }
  catch (error) { if (missing(error)) return false; throw error; }
}

function trimCache(dir: string, current: string) {
  const files = readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    try { const { size, mtimeMs } = statSync(path); return [{ path, size, mtimeMs }]; }
    catch (error) { if (missing(error)) return []; throw error; }
  }).toSorted((a, b) => b.mtimeMs - a.mtimeMs);
  let bytes = 0;
  for (const file of files) {
    bytes += file.size;
    if (bytes <= 1024 ** 3 || file.path === current) continue;
    try { unlinkSync(file.path); } catch (error) { if (!missing(error)) throw error; }
  }
}

async function prepare({ project, dir, request }: { project: string; dir: string; request: TuningPreviewRequest }) {
  const { round, values, from, end } = request;
  if (round.epoch !== projectDirectoryEpoch(project)) throw new Error('Source changed before the preview could be prepared.');
  await import('./tsx-test-hooks.ts');
  // SAFETY: a project's video entry provides its authored video tuning resolver, as it does in the live viewer.
  const source = await import(pathToFileURL(join(project, 'video.tsx')).href) as { tuning?: Tuning<{ format?: { width?: number } }> };
  const resolved = source.tuning?.resolve(round.subject, values);
  if (!resolved || !Number.isSafeInteger(from) || !Number.isSafeInteger(end) || from < 0 || end <= from || end > resolved.frames)
    throw new Error('The preview range must be inside this candidate.');
  const width = resolved.piece.format?.width ?? DEFAULT_VIDEO_FORMAT.width, { fps } = resolved;
  const scale = Math.min(.5, 640 / width), scope = hash([round, resolved.piece.format ?? null, fps, width, scale, 'rehearsal']);
  const candidate = hash(resolved.values ?? values);
  const frames = Array.from({ length: end - from }, (_, i) => i + from);
  const keys = frames.map(frame => hash([scope, frame, resolved.pictureInputs?.(frame) ?? candidate]));
  // Sound may begin outside the trim. Its digest includes the complete candidate.
  const id = hash([keys, candidate]), out = join(dir, id + '.mp4');
  try { const now = new Date(); utimesSync(out, now, now); return id; }
  catch (error) { if (!missing(error)) throw error; }
  const ledger = await openRenderLedger(project);
  const session = await openRenderSession(project, { workers: 1, device: ledger.paints ? 'gpu' : 'cpu', ledger });
  const inputProps = session.props({ tuningSubject: round.subject, tuningValues: values, draft: { scale, rehearsal: true } });
  await withStudioTemp('rehearsal', async job => {
    const frameDir = join(job, 'pictures');
    mkdirSync(frameDir);
    const staged = (frame: number) => join(frameDir, String(frame - from) + '.jpg');
    const cached = (frame: number) => join(dir, keys[frame - from] + '.jpg');
    const needed = frames.filter(frame => !reuse(cached(frame), staged(frame)));
    for (let i = 0; i < needed.length; i += 90) {
      const batch = needed.slice(i, i + 90);
      // oxlint-disable-next-line no-await-in-loop -- one bounded batch of pictures is drawn before the next uses its render lanes
      const { fileFor } = await session.renderStills(join(job, String(i)), batch, { w: Math.round(width * scale), inputProps });
      for (const frame of batch) {
        linkSync(fileFor(frame), staged(frame));
        renameSync(fileFor(frame), cached(frame));
      }
    }
    const sound = join(job, 'audio.wav');
    const timeline = { fps, durationInFrames: resolved.frames };
    await session.renderAudio({ out: sound, timeline, frames: { from, end }, inputProps });
    const encoded = join(job, 'preview.mp4');
    await runFfmpegAsync(['-y', '-v', 'error', '-framerate', String(fps), '-i', join(frameDir, '%d.jpg'), '-i', sound,
      '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
      '-af', 'apad', '-c:a', 'aac', '-b:a', '192k', '-t', String(frames.length / fps), '-movflags', '+faststart', encoded]);
    if (projectDirectoryEpoch(project) !== round.epoch) throw new Error('Source changed while preparing the preview.');
    renameSync(encoded, out);
    trimCache(dir, out);
  });
  return id;
}

exitStudioProcessOnSignals();
process.once('disconnect', () => process.exit(1));
process.once('message', (input: Parameters<typeof prepare>[0]) => {
  void runAsStudioGpuJob({ kind: 'interactive', command: 'preview ' + basename(input.project) }, () => prepare(input))
    .then(id => process.send?.(id, error => process.exit(error ? 1 : 0)), error => {
      process.stderr.write(String(error) + '\n'); process.exit(1);
    });
});
