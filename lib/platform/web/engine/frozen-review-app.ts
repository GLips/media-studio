import { fork } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { workspaceCheckoutNamed } from '#lib/platform/project/engine/workspace-checkouts.ts';
import { withFrozenEngine } from '#lib/platform/project/engine/frozen-engine-checkout.ts';
import { readFrozenProjectRecord } from '#lib/platform/project/engine/frozen-project-record.ts';
import { listStudioProjects, STUDIO_PROJECTS_DIR } from '#lib/platform/project/engine/studio-project.ts';

const serving = new Map<string, Promise<string>>();

// Start Vite in the pinned process (a frozen checkout's, or an agent worktree's studio): it resolves the Player, its plugins and the app itself relative to that checkout.
function serve(root: string): Promise<string> {
  const existing = serving.get(root);
  if (existing) return existing;
  const program = `
    import { startStudioAppViteServer } from './lib/platform/web/engine/studio-app-server.ts';
    process.on('disconnect', () => process.exit(0));
    const server = await startStudioAppViteServer({ port: 0, instanceId: null });
    process.send(server.httpServer.address().port);
  `;
  const child = fork('', [], { cwd: root, execArgv: ['--input-type=module', '-e', program], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const ready = new Promise<string>((resolve, reject) => {
    child.once('message', (port) => {
      if (typeof port === 'number') resolve(`http://localhost:${port}`);
      else reject(new Error('Frozen review server returned no port'));
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      serving.delete(root);
      reject(new Error(`Frozen review server exited (${code})`));
    });
  });
  serving.set(root, ready);
  return ready;
}

/** The app that can execute this project's live plan and replay, or the current app for an active project. */
export async function frozenReviewOrigin(name: string): Promise<string | null> {
  if (!listStudioProjects().includes(name)) return null;
  const project = join(STUDIO_PROJECTS_DIR, name);
  const record = readFrozenProjectRecord(project);
  return record ? withFrozenEngine({ project, record, mode: 'review' }, serve) : null;
}

/**
 * The app of the studio worktree that holds the work/ checkout `checkout`, running that branch's code, so its live
 * plan and previews run what the agent wrote. Null when the checkout's folder isn't a studio worktree's work/ (a
 * work/ worktree made on its own has no studio code beside it).
 */
export async function checkoutReviewOrigin(checkout: string): Promise<string | null> {
  const { root } = workspaceCheckoutNamed(checkout);
  const studio = dirname(root);
  if (basename(root) !== 'work' || !existsSync(join(studio, 'lib/platform/web/engine/studio-app-server.ts'))) return null;
  return serve(realpathSync(studio));
}
