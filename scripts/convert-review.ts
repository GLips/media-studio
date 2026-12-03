// convert-review.ts: rewrites a one-file review (review/review.json) as a file per note, decision and sign-off, for
// a work/ checkout or branch that still holds one. Run it after merging main, then commit the result:
//
//   node scripts/convert-review.ts [project…]
//
// No projects named means every project in this checkout's work/ holding review/review.json. Note ids keep their
// numbers (#12 stays #12). Safe to rerun: a converted project has no review.json left. A project holding review.json
// beside per-note files is refused by name; keep whichever is current, then run it again.
//
// Throwaway: delete it once no branch holds a review/review.json.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ReviewRecordsExist, writeReviewRecordsWhole } from '#lib/output/review/engine/review-file.ts';
import type { ReviewDecision, ReviewFile, ReviewSignoff, ReviewThread } from '#lib/output/review/models/review-threads.ts';
import { resolveStudioProject, STUDIO_PROJECTS_DIR } from '#lib/platform/project/engine/studio-project.ts';

/** The one-file review's shape: numbered ids and a `rev` on everything. */
type OneFileReview = {
  threads: (Omit<ReviewThread, 'id' | 'anchor'> & { id: number; anchor: ReviewThread['anchor'] | { on: 'decision'; decision: number } })[];
  decisions: (Omit<ReviewDecision, 'id'> & { id: number })[];
  signoffs: ReviewSignoff[];
  planHandover?: { at: string };
};

function withoutRev<T extends object>(record: T): T {
  // SAFETY: only `rev` is dropped, which no record type declares.
  return Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'rev')) as T;
}

function reviewFileOfOneFile(old: OneFileReview): ReviewFile {
  return {
    revision: '',
    threads: old.threads.map((t) => ({
      ...withoutRev(t), id: String(t.id), entries: t.entries.map(withoutRev),
      // SAFETY: only a decision anchor's `decision` was a number; every other anchor is already a ReviewAnchor.
      anchor: t.anchor.on === 'decision' ? { ...t.anchor, decision: String(t.anchor.decision) } : t.anchor as ReviewThread['anchor'],
    })),
    decisions: old.decisions.map((d) => ({ ...withoutRev(d), id: String(d.id) })),
    signoffs: old.signoffs.map(withoutRev),
    ...(old.planHandover && { planHandover: old.planHandover }),
  };
}

const oneFileOf = (dir: string) => join(dir, 'review', 'review.json');
const named = process.argv.slice(2).flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean);
const dirs = named.length
  ? named.map((p) => resolveStudioProject(p))
  : readdirSync(STUDIO_PROJECTS_DIR).map((p) => join(STUDIO_PROJECTS_DIR, p)).filter((dir) => existsSync(oneFileOf(dir)));
const refused: string[] = [];
for (const dir of dirs) {
  if (!existsSync(oneFileOf(dir))) {
    console.log(`nothing to convert in ${dir}`);
    continue;
  }
  // SAFETY: review.json was only ever written by the one-file store, in this shape.
  const old = JSON.parse(readFileSync(oneFileOf(dir), 'utf8')) as OneFileReview;
  try {
    writeReviewRecordsWhole(dir, reviewFileOfOneFile(old), ['review.json']);
    console.log(`converted ${dir}`);
  } catch (error) {
    if (!(error instanceof ReviewRecordsExist)) throw error;
    refused.push(`${dir} has review/review.json and per-note files both: keep one, then run this again`);
  }
}
if (!dirs.length) console.log('no project here holds review/review.json');
if (refused.length) {
  console.error(refused.join('\n'));
  process.exitCode = 1;
}
