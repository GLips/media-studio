// checkout-keep.ts: a worktree's file the review comes to depend on, kept in main. Once an op ties review state to a
// file in an agent's worktree (a note or reply on it, a sign-off, a decision candidate), its exact bytes are copied to
// main's project at out/<label>/<hash>/<path> before the op is acknowledged, so the review still has them once the
// worktree goes. Beside the copy, <copy>.kept.json says where it came from; a render's snapshot comes along too.
//
// Negative space: nothing announces a kept file. It is a normal file in main's project; its notes find it by the
// original path its sidecar names (reviewPlacementTargetOf), and a pinned version by its hash (reviewedVersionOf).
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { listRenderArchive } from '#lib/output/render/engine/render-archive.ts';
import { renderFileStamp, renderSnapshotPath } from '#lib/output/render/engine/render-snapshot.ts';
import { replaceFileWhole } from '#lib/platform/files/engine/replace-file-whole.ts';
import { MAIN_WORKSPACE_CHECKOUT_ID, mainWorkspaceCheckout, workspaceCheckoutNamed, type WorkspaceCheckout } from '#lib/platform/project/engine/workspace-checkouts.ts';
import { ReviewOpRefused } from '../models/review-ops.ts';
import type { ReviewFileRef } from '../models/review-threads.ts';
import type { ProjectLocation } from './project-media.ts';

/** Where a kept copy came from: its worktree's label and branch, its path in the project there, and its bytes' hash. */
export type CheckoutKeptFrom = { checkout: string; branch: string | null; path: string; hash: string; keptAt: string };

const keptSidecarOf = (copy: string) => `${copy}.kept.json`;

/** Where `ref` from the checkout labelled `label` is kept, by its path in main's project. A `/` in a label becomes `--`. */
export const keptCopyPathOf = (label: string, ref: ReviewFileRef) => `out/${label.replaceAll('/', '--')}/${ref.hash}/${ref.path}`;

const snapshotOf = (bytes: string) => (existsSync(renderSnapshotPath(bytes)) ? renderSnapshotPath(bytes) : null);

/** The bytes of `ref` in the worktree project at `dir`: the file while it still is them, else its archived render. */
function worktreeBytesOf(dir: string, ref: ReviewFileRef): { file: string; snapshot: string | null } | undefined {
  const file = resolve(dir, ...ref.path.split('/'));
  if (!file.startsWith(resolve(dir) + sep)) throw new ReviewOpRefused(`${ref.path} isn't inside the project`);
  if (existsSync(file) && renderFileStamp(file).hash === ref.hash) return { file, snapshot: snapshotOf(file) };
  const archived = listRenderArchive(dir).find((e) => e.hash === ref.hash);
  return archived && { file: archived.file, snapshot: snapshotOf(archived.file) };
}

/**
 * Copies each of `tied` from the worktree project `at` (of `checkout`) into the main project at `mainProjectDir`, but
 * those kept already. Refuses (ReviewOpRefused) one of `firstTied` whose bytes are gone, so the op naming it isn't
 * acknowledged; one the review already named is kept only if its bytes are still there.
 */
export function keepFilesInMain(
  from: { at: ProjectLocation; checkout: Pick<WorkspaceCheckout, 'id' | 'branch'> }, mainProjectDir: string,
  tied: readonly ReviewFileRef[], firstTied: readonly ReviewFileRef[],
): void {
  const required = new Set(firstTied.map((ref) => `${ref.hash}:${ref.path}`));
  for (const ref of tied) {
    const copy = join(mainProjectDir, ...keptCopyPathOf(from.checkout.id, ref).split('/'));
    if (existsSync(keptSidecarOf(copy))) continue;
    const bytes = worktreeBytesOf(from.at.dir, ref);
    if (!bytes && required.has(`${ref.hash}:${ref.path}`)) throw new ReviewOpRefused(`${ref.path} in ${from.checkout.id} is no longer the bytes ${ref.hash}`);
    if (!bytes) continue;
    mkdirSync(dirname(copy), { recursive: true });
    const staged = `${copy}.keeping`;
    copyFileSync(bytes.file, staged, constants.COPYFILE_FICLONE);
    if (renderFileStamp(staged).hash !== ref.hash) throw new ReviewOpRefused(`${ref.path} in ${from.checkout.id} changed while it was kept: try again`);
    renameSync(staged, copy);
    if (bytes.snapshot) copyFileSync(bytes.snapshot, renderSnapshotPath(copy), constants.COPYFILE_FICLONE);
    // Written last: a copy counts as kept only once its sidecar is there, so one cut short is redone.
    const kept: CheckoutKeptFrom = { checkout: from.checkout.id, branch: from.checkout.branch, path: ref.path, hash: ref.hash, keptAt: new Date().toISOString() };
    replaceFileWhole(keptSidecarOf(copy), `${JSON.stringify(kept, null, 2)}\n`);
  }
}

/** keepFilesInMain for the project `at` in its own checkout; nothing for main's own files. */
export function keepCheckoutFiles(at: ProjectLocation, ties: { tied: readonly ReviewFileRef[]; firstTied: readonly ReviewFileRef[] }): void {
  if (at.checkout === MAIN_WORKSPACE_CHECKOUT_ID || !ties.tied.length) return;
  keepFilesInMain({ at, checkout: workspaceCheckoutNamed(at.checkout) }, join(mainWorkspaceCheckout().projectsDir, at.project), ties.tied, ties.firstTied);
}

/** Where the kept copy `copy` (absolute) came from; undefined for any other file. */
export function readCheckoutKeptFrom(copy: string): CheckoutKeptFrom | undefined {
  // SAFETY: only keepFilesInMain writes kept sidecars.
  return existsSync(keptSidecarOf(copy)) ? JSON.parse(readFileSync(keptSidecarOf(copy), 'utf8')) as CheckoutKeptFrom : undefined;
}

/** A kept copy of `ref` in the project at `projectDir`, from any worktree, by its path in the project; undefined if none. */
export function findKeptCopy(projectDir: string, ref: ReviewFileRef): string | undefined {
  const out = join(projectDir, 'out');
  if (!existsSync(out)) return undefined;
  return readdirSync(out).map((folder) => `out/${folder}/${ref.hash}/${ref.path}`)
    .find((path) => existsSync(keptSidecarOf(join(projectDir, ...path.split('/')))));
}

/** A kept copy in main's project: its path there, and where it came from. */
export type KeptCopy = { path: string; from: CheckoutKeptFrom };

const KEPT_SIDECAR_END = '.kept.json';

/** Every copy main's project at `projectDir` kept from the worktree labelled `label`, the latest kept first. */
export function listKeptCopiesFrom(projectDir: string, label: string): KeptCopy[] {
  const folder = `out/${label.replaceAll('/', '--')}`;
  if (!existsSync(join(projectDir, folder))) return [];
  return readdirSync(join(projectDir, folder), { recursive: true, encoding: 'utf8' })
    .filter((entry) => entry.endsWith(KEPT_SIDECAR_END))
    .map((entry) => `${folder}/${entry.slice(0, -KEPT_SIDECAR_END.length).split(sep).join('/')}`)
    .flatMap((path) => {
      const from = readCheckoutKeptFrom(join(projectDir, ...path.split('/')));
      return from ? [{ path, from }] : [];
    })
    .toSorted((a, b) => b.from.keptAt.localeCompare(a.from.keptAt));
}
