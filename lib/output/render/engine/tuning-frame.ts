import { fork } from 'node:child_process';
import { join, resolve } from 'node:path';
import type { TuningFrameRequest } from '#lib/platform/tuning/models/tuning.ts';

/** Launch in the server-resolved project directory's studio checkout. Resolves only after the child exits. */
export function drawTuningFrame(project: string, request: TuningFrameRequest, drawing: () => void, signal?: AbortSignal): Promise<Buffer> {
  signal?.throwIfAborted();
  const cwd = resolve(project, '../../..');
  return new Promise((accept, reject) => {
    const child = fork(join(cwd, 'lib/output/render/engine/tuning-frame-worker.ts'), [], {
      cwd, execArgv: [], env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'STUDIO_GPU_LEASE_TICKET')),
      serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    let stderr = '', png: Buffer | undefined;
    child.stderr?.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-4000); });
    child.on('message', message => {
      if (message === 'drawing') drawing();
      else if (Buffer.isBuffer(message)) png = message;
    });
    const cancel = () => { child.kill(); };
    signal?.addEventListener('abort', cancel, { once: true });
    child.once('error', reject);
    child.once('close', (code, exitSignal) => {
      signal?.removeEventListener('abort', cancel);
      if (code === 0 && png) accept(png);
      else reject(new Error(stderr.trim() || `Checked frame worker exited (${exitSignal ?? code})`));
    });
    child.send({ project, request }, error => { if (error) { child.kill(); reject(error); } });
  });
}
