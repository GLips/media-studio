// review-file.ts: a project's review on disk, a file per record under review/: threads/<id>.json, decisions/<id>.json,
// signoffs/<what>.json and plan-handover.json, beside the frame images in frames/. Two git branches that each add
// notes add different files, so their reviews merge cleanly.
//
// Every write goes through applyReviewOps, which applies the ops (review-ops.ts) to the newest records under the
// folder's lock. One op batch can change several records (resolving notes) and frame images, so such a batch is written
// as a journal first (review/.journal.json), then file by file: a writer that dies midway leaves the journal, which the
// next writer replays and every reader overlays, so no one sees half a batch.
//
// An older review/review.json is refused (ReviewFormatOutdated); `node scripts/convert-review.ts` rewrites it as records.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { archiveRender } from '#lib/output/render/engine/render-archive.ts';
import { loadRenderSnapshot } from '#lib/output/render/engine/render-snapshot.ts';
import { replaceFileWhole } from '#lib/platform/files/engine/replace-file-whole.ts';
import { applyReviewOpsToFile, ReviewOpRefused, reviewStampAfter, reviewOpsFileTiesOf, type ReviewOp, type ReviewOpsContext, type ReviewOpsApplied, type ReviewOpsConflict, type ReviewRenderRef } from '../models/review-ops.ts';
import {
  compareReviewThreadsByOpening, emptyReviewFile, REVIEW_ID_BYTES, reviewIdOfBytes, type ReviewAuthor, type ReviewDecision, type ReviewFile, type ReviewSignoff, type ReviewThread, type ReviewId, type ReviewWrittenOn,
} from '../models/review-threads.ts';
import { keepCheckoutFiles } from './checkout-keep.ts';
import type { ProjectLocation } from './project-media.ts';
import { withReviewStoreLock } from './review-store.ts';

/** A new thread's or decision's id, for a command to open it with. */
export const newReviewId = (): ReviewId => reviewIdOfBytes(randomBytes(REVIEW_ID_BYTES));

/** Thrown for a project whose review is still the one-file review/review.json of before per-record files. */
export class ReviewFormatOutdated extends Error {
  override readonly name = 'ReviewFormatOutdated';
}

const reviewDirOf = (projectDir: string) => join(projectDir, 'review');
const REVIEW_RECORD_FOLDERS = ['threads', 'decisions', 'signoffs'] as const;
const PLAN_HANDOVER_RECORD = 'plan-handover.json';
const REVIEW_JOURNAL = '.journal.json';

/** A batch as written: each record's text or frame's bytes (base64) by its path under review/, and the paths it removes. */
type ReviewJournal = { writes: { path: string; text?: string; base64?: string }[]; deletes: string[] };

const shortHash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);
const recordText = (value: ReviewThread | ReviewDecision | ReviewSignoff | { at: string }) => `${JSON.stringify(value, null, 2)}\n`;

/** A sign-off's file is named by what it signs, so signing the same thing again replaces it, in any branch. */
const signoffRecordOf = (s: ReviewSignoff) => `signoffs/${s.on === 'plan' ? `plan-${shortHash(s.scene)}` : `render-${shortHash(s.path)}`}.json`;

/** The review as record files, by path under review/: what's on disk once it's written. */
function reviewRecordsOf(file: ReviewFile): Map<string, string> {
  const records = new Map<string, string>([
    ...file.threads.map((t): [string, string] => [`threads/${t.id}.json`, recordText(t)]),
    ...file.decisions.map((d): [string, string] => [`decisions/${d.id}.json`, recordText(d)]),
    ...file.signoffs.map((s): [string, string] => [signoffRecordOf(s), recordText(s)]),
  ]);
  if (file.planHandover) records.set(PLAN_HANDOVER_RECORD, recordText(file.planHandover));
  return records;
}

/** The records under `folder/`, parsed. */
function parsedRecords<T>(records: ReadonlyMap<string, string>, folder: string): T[] {
  // SAFETY: applyReviewOps is the records' only writer, each in the shape its folder names.
  return [...records].filter(([path]) => path.startsWith(`${folder}/`)).map(([, text]) => JSON.parse(text) as T);
}

function reviewFileOfRecords(records: ReadonlyMap<string, string>, revision: string): ReviewFile {
  const handover = records.get(PLAN_HANDOVER_RECORD);
  return {
    revision,
    threads: parsedRecords<ReviewThread>(records, 'threads').toSorted(compareReviewThreadsByOpening),
    decisions: parsedRecords<ReviewDecision>(records, 'decisions').toSorted((a, b) => a.at.localeCompare(b.at)),
    signoffs: parsedRecords<ReviewSignoff>(records, 'signoffs').toSorted((a, b) => a.at.localeCompare(b.at)),
    // SAFETY: as parsedRecords'.
    ...(handover && { planHandover: JSON.parse(handover) as { at: string } }),
  };
}

/** The record files under review/ by path there, each with its stat key: what a read hashes to know what changed. */
function listReviewRecordFiles(reviewDir: string): { path: string; key: string }[] {
  const listed = REVIEW_RECORD_FOLDERS.flatMap((folder) => (existsSync(join(reviewDir, folder))
    ? readdirSync(join(reviewDir, folder)).filter((name) => name.endsWith('.json')).map((name) => `${folder}/${name}`)
    : []));
  for (const extra of [PLAN_HANDOVER_RECORD, REVIEW_JOURNAL]) if (existsSync(join(reviewDir, extra))) listed.push(extra);
  return listed.toSorted().map((path) => {
    const { mtimeMs, size, ino } = statSync(join(reviewDir, path));
    return { path, key: `${ino}:${mtimeMs}:${size}` };
  });
}

// SAFETY: only applyReviewOps writes the journal.
const readReviewJournal = (reviewDir: string) => JSON.parse(readFileSync(join(reviewDir, REVIEW_JOURNAL), 'utf8')) as ReviewJournal;

const texts = new Map<string, { key: string; text: string }>();
const reviews = new Map<string, { revision: string; file: ReviewFile }>();

/**
 * The project's review as on disk now, an empty one before the first note, with a journal left by a writer that died
 * laid over it. A repeat read costs a stat per record. Read-only: the object is shared between callers until a record
 * changes.
 */
export function readReviewFile(projectDir: string): ReviewFile {
  const reviewDir = reviewDirOf(projectDir);
  if (existsSync(join(reviewDir, 'review.json'))) throw new ReviewFormatOutdated(`${projectDir} keeps its review in review/review.json, from before a file per note: run node scripts/convert-review.ts`);
  for (let attempt = 0; ; attempt++) {
    try {
      const file = readStableReview(projectDir, reviewDir);
      if (file) return file;
    } catch (error) {
      // A writer can finish a journal, or delete a record, between listing its name and reading its bytes.
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT') || attempt >= 8) throw error;
    }
  }
}

const recordRevision = (files: ReturnType<typeof listReviewRecordFiles>) => shortHash(files.map(f => `${f.path}=${f.key}`).join('\n'));

function readStableReview(projectDir: string, reviewDir: string): ReviewFile | undefined {
  const files = listReviewRecordFiles(reviewDir);
  const revision = recordRevision(files);
  const cached = reviews.get(projectDir);
  if (cached?.revision === revision) return cached.file;
  const records = new Map<string, string>();
  for (const { path, key } of files) {
    if (path === REVIEW_JOURNAL) continue;
    const absolute = join(reviewDir, path), known = texts.get(absolute);
    const text = known?.key === key ? known.text : readFileSync(absolute, 'utf8');
    texts.set(absolute, { key, text });
    records.set(path, text);
  }
  const journal = files.some((f) => f.path === REVIEW_JOURNAL) && existsSync(join(reviewDir, REVIEW_JOURNAL)) ? readReviewJournal(reviewDir) : undefined;
  if (journal) {
    for (const { path, text } of journal.writes) if (text !== undefined) records.set(path, text);
    for (const path of journal.deletes) records.delete(path);
  }
  // The journal can disappear after the reader has collected only part of its batch. Retry against the finished records.
  if (recordRevision(listReviewRecordFiles(reviewDir)) !== revision) return undefined;
  const file = reviewFileOfRecords(records, revision);
  reviews.set(projectDir, { revision, file });
  return file;
}

/**
 * The review to show beside the project's files: an outdated one (a worktree branch cut before a file per note) reads
 * as empty until the branch takes main's converted review. Writing to it still throws.
 */
export function readReviewFileOrEmpty(projectDir: string): ReviewFile {
  try {
    return readReviewFile(projectDir);
  } catch (error) {
    if (error instanceof ReviewFormatOutdated) return emptyReviewFile();
    throw error;
  }
}

/** Writes the journal's files and removes its deletions, then the journal: what a batch does, and what a replay redoes. */
function playReviewJournal(reviewDir: string, journal: ReviewJournal) {
  for (const { path, text, base64 } of journal.writes) replaceFileWhole(join(reviewDir, path), text ?? Buffer.from(base64 ?? '', 'base64'));
  for (const path of journal.deletes) rmSync(join(reviewDir, path), { force: true });
  rmSync(join(reviewDir, REVIEW_JOURNAL), { force: true });
}

/** A project-relative path from a client, refused when it climbs out of the project. */
function insideProject(projectDir: string, path: string): string {
  const file = resolve(projectDir, path);
  if (!file.startsWith(resolve(projectDir) + sep)) throw new ReviewOpRefused(`${path} isn't inside the project`);
  return file;
}

/**
 * A note's render, with the commits its snapshot names when the snapshot is of those bytes. Those bytes are archived
 * too, if nothing has yet (a render replaced outside `studio render`), so a later render can be compared against them.
 */
function writtenOnIn(projectDir: string, render: ReviewRenderRef): ReviewWrittenOn {
  const file = insideProject(projectDir, render.path);
  const loaded = existsSync(file) ? loadRenderSnapshot(file) : undefined;
  const snapshot = loaded?.kind === 'snapshot' && loaded.snapshot.render.hash === render.hash ? loaded.snapshot : undefined;
  if (snapshot) archiveRender(projectDir, file, snapshot);
  return { path: render.path, hash: render.hash, ...(snapshot && { commit: snapshot.source }) };
}

/** A frame image's path from the project (`review/frames/12.jpg`) as the journal names it, under review/. */
function frameImageInReview(path: string): string {
  if (!path.startsWith('review/frames/') || path.split('/').some((part) => part === '..')) throw new ReviewOpRefused(`${path} isn't a frame image`);
  return path.slice('review/'.length);
}

/** What `applied` changes on disk, as a journal: records that differ from `before`'s, and frame images. */
function reviewJournalOf(before: ReviewFile, applied: ReviewOpsApplied): ReviewJournal {
  const old = reviewRecordsOf(before), next = reviewRecordsOf(applied.file);
  return {
    writes: [
      ...[...next].filter(([path, text]) => old.get(path) !== text).map(([path, text]) => ({ path, text })),
      ...applied.writes.map(({ path, bytes }) => ({ path: frameImageInReview(path), base64: Buffer.from(bytes).toString('base64') })),
    ],
    deletes: [...[...old.keys()].filter((path) => !next.has(path)), ...applied.deletes.map(frameImageInReview)],
  };
}

/**
 * Applies `ops` as `author` to the newest review of the project `at` under its lock, all or none: a refusal throws
 * ReviewOpRefused, a stale edit returns the conflict and writes nothing. The files the ops tie the review to are kept in
 * main first, when `at` is a worktree's (checkout-keep.ts). The result's file is the review as written.
 */
export function applyReviewOps(at: ProjectLocation, ops: readonly ReviewOp[], author: ReviewAuthor): ReviewOpsApplied | ReviewOpsConflict {
  const projectDir = at.dir;
  for (const op of ops) {
    if (op.op !== 'decision.put') continue;
    for (const { media } of op.decision.candidates) {
      if (media && !existsSync(insideProject(projectDir, media.path))) throw new ReviewOpRefused(`candidate ${media.path} isn't in the project`);
    }
  }
  return updateReviewFile(at, author, (file, context) => applyReviewOpsToFile(file, ops, context));
}

/** Elect and change related records against one locked read, with the same recovery and file retention as ordinary ops. */
export function updateReviewFile(at: ProjectLocation, author: ReviewAuthor,
  update: (file: ReviewFile, context: ReviewOpsContext) => ReviewOpsApplied | ReviewOpsConflict): ReviewOpsApplied | ReviewOpsConflict {
  const projectDir = at.dir;
  const reviewDir = reviewDirOf(projectDir);
  return withReviewStoreLock(join(reviewDir, '.review'), () => {
    if (existsSync(join(reviewDir, REVIEW_JOURNAL))) playReviewJournal(reviewDir, readReviewJournal(reviewDir));
    const current = readReviewFile(projectDir);
    const applied = update(current, { author, now: reviewStampAfter(current, new Date().toISOString()), writtenOnOf: (render) => writtenOnIn(projectDir, render) });
    if ('conflict' in applied) return applied;
    if (applied.file === current && !applied.writes.length && !applied.deletes.length) return applied;
    keepCheckoutFiles(at, reviewOpsFileTiesOf(current, applied));
    const journal = reviewJournalOf(current, applied);
    // One file alone needs no journal: replacing it is already whole.
    if (journal.writes.length + journal.deletes.length > 1) replaceFileWhole(join(reviewDir, REVIEW_JOURNAL), JSON.stringify(journal));
    playReviewJournal(reviewDir, journal);
    return { ...applied, file: readReviewFile(projectDir) };
  });
}

/** When the review last changed (ISO), or null before its first record. */
export function readReviewChangedAt(projectDir: string): string | null {
  const reviewDir = reviewDirOf(projectDir);
  return listReviewRecordFiles(reviewDir).map((f) => statSync(join(reviewDir, f.path)).mtime.toISOString()).toSorted().at(-1) ?? null;
}

/** Thrown when a whole review would land where records already are: it starts a review, never overwrites one. */
export class ReviewRecordsExist extends Error {
  override readonly name = 'ReviewRecordsExist';
}

/**
 * Writes `review` as the project's whole review, removing `removing` (paths under review/), under the lock and through
 * the journal, so a write cut short finishes on the next one. For a review brought in from elsewhere
 * (scripts/convert-review.ts); throws ReviewRecordsExist when the project already has records.
 */
export function writeReviewRecordsWhole(projectDir: string, review: ReviewFile, removing: readonly string[]): void {
  const reviewDir = reviewDirOf(projectDir);
  withReviewStoreLock(join(reviewDir, '.review'), () => {
    if (existsSync(join(reviewDir, REVIEW_JOURNAL))) playReviewJournal(reviewDir, readReviewJournal(reviewDir));
    if (listReviewRecordFiles(reviewDir).length) throw new ReviewRecordsExist(`${projectDir} already has review records`);
    const journal: ReviewJournal = { writes: [...reviewRecordsOf(review)].map(([path, text]) => ({ path, text })), deletes: [...removing] };
    replaceFileWhole(join(reviewDir, REVIEW_JOURNAL), JSON.stringify(journal));
    playReviewJournal(reviewDir, journal);
  });
}
