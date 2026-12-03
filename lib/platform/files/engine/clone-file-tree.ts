// clone-file-tree.ts: a copy-on-write copy of a file or a whole folder in one APFS clonefile(2) call. A folder cloned
// file by file (cp -c -R, fs.cp) makes one file-system event per file, and a flood of them makes macOS's fseventsd
// leak memory until a reboot; one clonefile call makes a handful however many files the tree holds. Node has no
// binding for it, so koffi calls it. Node only.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { constants } from 'node:os';

/** clonefile(2)'s errnos for a volume that can't clone: another device, or a file system other than APFS. */
const CLONE_REFUSED_ERRNOS = new Set([constants.errno.EXDEV, constants.errno.ENOTSUP]);

/** clonefile(2)'s flag to clone a symlink as the link, as cp -R copies one, not the file it names. */
const CLONE_NOFOLLOW = 0x0001;

type ClonefileBinding = { call: (from: string, to: string, flags: number) => number; errno: () => number };

let binding: ClonefileBinding | null | undefined;

/**
 * clonefile, or null off macOS. koffi is found from this module, else from `from`: a git hook seeds a new worktree
 * before it has node_modules, and what it clones lies in the main checkout, whose node_modules holds koffi.
 */
function clonefileBinding(from: string): ClonefileBinding | null {
  if (binding !== undefined) return binding;
  if (process.platform !== 'darwin') return (binding = null);
  const require = createRequire(import.meta.url);
  // SAFETY: koffi's CommonJS export, the parts of it this module calls.
  const koffi = require(require.resolve('koffi', { paths: [import.meta.dirname, from] })) as {
    load: (library: string) => { func: (signature: string) => ClonefileBinding['call'] };
    errno: () => number;
  };
  const call = koffi.load('libSystem.B.dylib').func('int clonefile(const char *src, const char *dst, uint32_t flags)');
  return (binding = { call, errno: () => koffi.errno() });
}

/**
 * Clones `from` (a file or a folder) to `to`, which mustn't exist and whose folder must. A volume that can't clone
 * gets a plain copy instead.
 */
export function cloneFileTree(from: string, to: string): void {
  const clonefile = clonefileBinding(from);
  if (clonefile) {
    if (clonefile.call(from, to, CLONE_NOFOLLOW) === 0) return;
    const errno = clonefile.errno();
    if (!CLONE_REFUSED_ERRNOS.has(errno)) {
      const name = Object.entries(constants.errno).find(([, value]) => value === errno)?.[0] ?? `errno ${errno}`;
      throw new Error(`clonefile ${from} → ${to} failed: ${name}`);
    }
  }
  execFileSync('cp', ['-R', from, to]);
}
