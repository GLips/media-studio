// review-watch.ts: `studio review watch`, the call an agent leaves running in the background to be woken by the
// reviewer. It blocks until the reviewer does something it hasn't delivered (a note, a reply, a resolve or reopen, a
// verdict, a sign-off), waits for the burst to settle, and returns it; `--follow` takes every burst.
//
// A watcher's state, out/.review/watch/<name>.json, holds the acts it delivered, so no run under that name repeats or
// misses one, and a heartbeat the page reads as presence. Parallel agents watch under their own names: a shared state
// hands each act to whichever watcher sees it first and hides it from the rest.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { setInterval as every } from 'node:timers/promises';
import { replaceFileWhole } from '#lib/platform/files/engine/replace-file-whole.ts';
import type { ReviewDecision, ReviewSignoff, ReviewThread } from '../models/review-threads.ts';
import { reviewWatchActsOf, type ReviewWatchAct } from '../models/review-watch-events.ts';
import { readReviewFile } from './review-file.ts';

const REVIEW_WATCH_POLL_MS = 300;
const REVIEW_WATCH_BEAT_MS = 5000;
/** A heartbeat older than this means the agent stopped watching. */
const REVIEW_WATCH_FRESH_MS = 15_000;

/** A watcher's saved state: the acts it has delivered, when it began watching and its last heartbeat (ISO). */
type ReviewWatchState = { delivered: string[]; since: string; beat: string };

const REVIEW_WATCH_NAME = /^[A-Za-z0-9._-]+$/;
const reviewWatchDirOf = (projectDir: string) => join(projectDir, 'out', '.review', 'watch');

function reviewWatchFileOf(projectDir: string, name: string) {
  if (!REVIEW_WATCH_NAME.test(name)) throw new Error(`a watcher's name is letters, digits, '.', '_' or '-', not ${JSON.stringify(name)}`);
  return join(reviewWatchDirOf(projectDir), `${name}.json`);
}

function readReviewWatchState(file: string): ReviewWatchState | undefined {
  // SAFETY: only this module writes watch files.
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as ReviewWatchState : undefined;
}

const beatIsFresh = (state: ReviewWatchState, now: number) => now - Date.parse(state.beat) < REVIEW_WATCH_FRESH_MS;

/** Whether any agent is watching the project now, since the earliest still watching; none when no heartbeat is fresh. */
export function readReviewWatchPresence(projectDir: string): { since: string } | undefined {
  const dir = reviewWatchDirOf(projectDir), now = Date.now();
  if (!existsSync(dir)) return undefined;
  const fresh = readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
    const state = readReviewWatchState(join(dir, f));
    return state && beatIsFresh(state, now) ? [state.since] : [];
  }).toSorted();
  return fresh.length ? { since: fresh[0] } : undefined;
}

export type ReviewWatchOptions = {
  projectDir: string;
  /** The watcher's name: a later run under it resumes from what this one delivered; other names see every act afresh. */
  name: string;
  /** Quiet after the first change before returning, so a burst of notes comes back as one. */
  settleMs: number;
  timeoutMs?: number;
};

/**
 * The reviewer's acts the watch hadn't delivered, oldest first, with what they're on: threads as stored, for the caller
 * to place on the render it hands off, and the decisions and sign-offs.
 */
export type ReviewWatchChange = { acts: ReviewWatchAct[]; changed: ReviewThread[]; decisions: ReviewDecision[]; signoffs: ReviewSignoff[] };

const uniqueDefined = <T,>(items: readonly (T | undefined)[]) => [...new Set(items.filter((item) => item !== undefined))];

function reviewWatchChangeOf(acts: readonly ReviewWatchAct[]): ReviewWatchChange {
  return { acts: [...acts], changed: uniqueDefined(acts.map((a) => a.thread)), decisions: uniqueDefined(acts.map((a) => a.decision)), signoffs: uniqueDefined(acts.map((a) => a.signoff)) };
}

/**
 * Each burst of the reviewer's acts the watch hasn't delivered, in turn, for good: waits for one, then for `settleMs`
 * with nothing new, and yields them, saving them as delivered. On `timeoutMs` with none since it began, yields
 * `{ timeout: true }` and ends.
 */
export async function* watchReviewChanges({ projectDir, name, settleMs, timeoutMs }: ReviewWatchOptions): AsyncGenerator<ReviewWatchChange | { timeout: true }> {
  const stateFile = reviewWatchFileOf(projectDir, name), saved = readReviewWatchState(stateFile);
  const startedAt = Date.now();
  const watchingSince = saved && beatIsFresh(saved, startedAt) ? saved.since : new Date(startedAt).toISOString();
  let delivered = new Set(saved?.delivered ?? []);
  const beat = (now: number) => {
    const state: ReviewWatchState = { delivered: [...delivered], since: watchingSince, beat: new Date(now).toISOString() };
    replaceFileWhole(stateFile, JSON.stringify(state));
    return now;
  };

  // `pending` names the undelivered acts last seen and `pendingAt` when that set last changed: the burst has settled
  // once it holds still for settleMs.
  let pending = '', pendingAt = 0, lastBeat = 0, woke = false;
  const poll = (): ReviewWatchChange | { timeout: true } | undefined => {
    const now = Date.now(), acts = reviewWatchActsOf(readReviewFile(projectDir));
    const fresh = acts.filter((a) => !delivered.has(a.key)), keys = fresh.map((a) => a.key).join('\n');
    if (keys !== pending) [pending, pendingAt] = [keys, now];
    // What woke it can be gone by the time the burst settles (a note resolved, then cleared): with nothing left to
    // hand off, it goes back to waiting rather than waking the agent for nothing.
    if (fresh.length && now - pendingAt >= settleMs) {
      // Only acts still in the review are remembered, so the state never outgrows the review.
      delivered = new Set(acts.map((a) => a.key));
      [pending, lastBeat, woke] = ['', beat(now), true];
      return reviewWatchChangeOf(fresh);
    }
    if (!fresh.length && !woke && timeoutMs !== undefined && now - startedAt >= timeoutMs) {
      beat(now);
      return { timeout: true };
    }
    if (now - lastBeat >= REVIEW_WATCH_BEAT_MS) lastBeat = beat(now);
    return undefined;
  };
  // A loop over a timer, not a poll that awaits itself: a watch left running for hours holds no growing promise chain.
  const first = poll();
  if (first) yield first;
  for await (const _tick of every(REVIEW_WATCH_POLL_MS)) {
    const polled = poll();
    if (polled) yield polled;
    if (polled && 'timeout' in polled) return;
  }
}

/** The reviewer's next burst of acts, or `{ timeout: true }` on `timeoutMs` with none: `watchReviewChanges`' first. */
export async function waitForReviewChange(options: ReviewWatchOptions): Promise<ReviewWatchChange | { timeout: true }> {
  for await (const change of watchReviewChanges(options)) return change;
  throw new Error('the watch timer ended');
}
