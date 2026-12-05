import { createHash } from 'node:crypto';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { STUDIO_PROJECTS_DIR } from '#lib/platform/project/engine/studio-project.ts';

const excluded = new Set(['.git', 'node_modules', 'out', 'review', '.cache', '.build']);
// These aliases are rewritten on bundle/load. Their source manifests and media are fingerprinted instead.
const aliasModule = /^generated\/(?:absent|brand|music|previs-clips|sfx-cues|stamp-paint-styles)\.ts$/;

/** Checkout-local source generation. ctime detects in-place replacements even with restored mtimes.
 * Includes authored source, schema, generated media and shared kits. Review writes and output never advance it.
 */
export function tuningSourceEpoch(project: string): string {
  if (basename(project) !== project || project === '.' || project === '..' || !project) throw new Error('Expected a project folder name');
  return projectDirectoryEpoch(join(STUDIO_PROJECTS_DIR, project));
}

/** Fingerprint the checkout owning a server-resolved project directory, including its shared studio and workspace files. */
export function projectDirectoryEpoch(projectDir: string): string {
  const dir = realpathSync(projectDir);
  const workspace = dirname(dirname(dir)), studio = dirname(workspace);
  const digest = createHash('sha256').update(dir);
  const visited = new Set<string>();
  function visit(path: string) {
    if (!existsSync(path) || aliasModule.test(relative(dir, path))) return;
    const real = realpathSync(path);
    if (visited.has(real)) return;
    visited.add(real);
    const stat = statSync(real, { bigint: true });
    if (stat.isDirectory()) {
      for (const name of readdirSync(real).toSorted()) if (!name.startsWith('.') && !excluded.has(name)) visit(join(real, name));
    } else if (stat.isFile()) {
      digest.update(JSON.stringify([real, String(stat.ino), String(stat.size), String(stat.ctimeNs)]));
    }
  }
  for (const root of [dir, join(studio, 'package-lock.json'), join(studio, 'lib'),
    ...['brands', 'paint-kits', 'techniques', 'library', 'library.local.json'].map(name => join(workspace, name))]) visit(root);
  return digest.digest('hex');
}
