import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { handOverReviewPlan } from './review-dashboard.ts';
import { readReviewFile } from './review-file.ts';

/** A temp project as main's own, so nothing is kept elsewhere. */
const mainAt = (dir: string) => ({ checkout: 'main', project: basename(dir), dir });


test('handing the plan over records when, and a project with no storyboard.ts has no plan to hand over', async () => {
  await withStudioTemp('review-handover', async (projectDir) => {
    assert.throws(() => handOverReviewPlan(mainAt(projectDir)), /no storyboard\.ts/);
    writeFileSync(join(projectDir, 'storyboard.ts'), 'export const storyboard = {};\n');
    handOverReviewPlan(mainAt(projectDir));
    const review = readReviewFile(projectDir);
    assert.ok(review.planHandover && !Number.isNaN(Date.parse(review.planHandover.at)));
  });
});
