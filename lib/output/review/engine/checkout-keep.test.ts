import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { renderFileStamp } from '#lib/output/render/engine/render-snapshot.ts';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { ReviewOpRefused } from '../models/review-ops.ts';
import { keepFilesInMain } from './checkout-keep.ts';
import { reviewedVersionOf, reviewPlacementTargetOf } from './review-artifact.ts';

const STILL = 'out/stills/poster.png';
const checkout = { id: 'codex/model-charcoal', branch: 'refs/heads/codex/model-charcoal' };

/** A worktree project and main's, side by side, with one still in the worktree. */
function withProjects(step: (worktree: string, main: string, ref: { path: string; hash: string }) => void) {
  withStudioTemp('checkout-keep', (temp) => {
    // Real, as resolveProjectLocation makes a project's folder: the temp root may sit behind a symlink.
    const root = realpathSync(temp);
    const worktree = join(root, 'worktree', 'demo'), main = join(root, 'main', 'demo');
    mkdirSync(join(worktree, 'out', 'stills'), { recursive: true });
    writeFileSync(join(worktree, STILL), 'first take');
    step(worktree, main, { path: STILL, hash: renderFileStamp(join(worktree, STILL)).hash });
  });
}

test("a worktree file the review ties to is kept in main, where its version is found and its notes' path still places", () => {
  withProjects((worktree, main, ref) => {
    keepFilesInMain({ at: { checkout: checkout.id, project: 'demo', dir: worktree }, checkout }, main, [ref], [ref]);
    // The worktree moves on; main never had the file.
    writeFileSync(join(worktree, STILL), 'second take');
    const at = { checkout: 'main', project: 'demo', dir: main };
    const kept = reviewedVersionOf(at, STILL, ref.hash);
    assert.equal(readFileSync(kept, 'utf8'), 'first take');
    assert.ok(kept.endsWith(`out/codex--model-charcoal/${ref.hash}/${STILL}`));
    assert.equal(reviewPlacementTargetOf(kept, `out/codex--model-charcoal/${ref.hash}/${STILL}`).path, STILL);
  });
});

test('an op first tying a file whose bytes are gone is refused, while one the review already named is passed over', () => {
  withProjects((worktree, main, ref) => {
    writeFileSync(join(worktree, STILL), 'overwritten');
    const from = { at: { checkout: checkout.id, project: 'demo', dir: worktree }, checkout };
    assert.throws(() => keepFilesInMain(from, main, [ref], [ref]), ReviewOpRefused);
    assert.doesNotThrow(() => keepFilesInMain(from, main, [ref], []));
  });
});
