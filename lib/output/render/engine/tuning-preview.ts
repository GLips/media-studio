import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { studioTempRoot } from '#lib/platform/temp/engine/studio-temp.ts';
import type { TuningPreviewRequest } from '../models/tuning-preview.ts';

export function tuningPreviewDirectory(project: string) {
  const dir = join(studioTempRoot(), 'tuning-previews', createHash('sha256').update(project).digest('hex'));
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Prepare in the project's own checkout. Cancellation stops the worker and the render resources it owns. */
export function renderTuningPreview(project: string, request: TuningPreviewRequest, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const cwd = resolve(project, '../../..'), dir = tuningPreviewDirectory(project);
  return new Promise((accept, reject) => {
    const child = fork(join(cwd, 'lib/output/render/engine/tuning-preview-worker.ts'), [], {
      cwd, execArgv: [], env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'STUDIO_GPU_LEASE_TICKET')),
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    let result: string | undefined, error = '';
    child.stderr?.on('data', (part: Buffer) => { error = (error + part.toString()).slice(-4000); });
    child.on('message', message => { if (typeof message === 'string') result = message; });
    const cancel = () => { child.kill(); };
    signal.addEventListener('abort', cancel, { once: true });
    child.once('error', reject);
    child.once('close', code => {
      signal.removeEventListener('abort', cancel);
      if (code === 0 && result && /^[a-f0-9]{64}$/.test(result) && existsSync(join(dir, result + '.mp4'))) accept(result);
      else reject(new Error(error.trim() || 'Draft preparation stopped.'));
    });
    child.send({ project, dir, request }, fail => { if (fail) { cancel(); reject(fail); } });
  });
}
