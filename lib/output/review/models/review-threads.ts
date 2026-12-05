// review-threads.ts: a project's review: its threads (notes on a render, a still, the plan, a decision or the whole
// project, each with its replies), the decisions an agent posts for the reviewer to choose, and the reviewer's
// sign-offs. On disk each is a file of its own under review/ (engine/review-file.ts), so notes left in two git
// branches merge without conflict; ReviewFile is them gathered.
//
// It changes only through ops (review-ops.ts). Where a thread shows on a render is worked out on read
// (review-placement.ts), never stored.
import type { TuningNoteContext } from '#lib/platform/tuning/models/tuning.ts';
import type { ReviewTuningRecord, ReviewTuningSignature } from './review-tuning.ts';
import type { SceneRung } from '#lib/timing/timeline/models/scene-rung.ts';
import type { ReviewMediaKind } from './review-context.ts';
import type { ReviewMoment } from './review-moment.ts';

/** Set by the channel, never by the op: the page writes as the reviewer, the CLI as the agent. */
export type ReviewAuthor = 'reviewer' | 'agent';
export type ReviewThreadState = 'open' | 'addressed' | 'resolved' | 'reopened';
/** `keep` is a standing constraint: listed with every hand-off, but never work for the agent to address. */
export type ReviewThreadKind = 'fix' | 'question' | 'keep';

/**
 * A thread's or decision's id, shared by both, so `#12` names one thing. Reviews older than per-record files hold
 * numbered ones (`12`); new ones are six random letters and digits, starting with a letter (`k3x9q2`), so two branches
 * never pick the same.
 */
export type ReviewId = string;

export type ReviewFile = {
  /**
   * A digest of the records as on disk: it changes with every write, so the page polls it and keys its reads on it.
   * Compared, never ordered or parsed.
   */
  revision: string;
  /** In the order they were opened. */
  threads: ReviewThread[];
  decisions: ReviewDecision[];
  signoffs: ReviewSignoff[];
  /** When the agent last handed the plan over for review (`studio review open --plan`): until then a plan waits on no one. */
  planHandover?: { at: string };
};

export type ReviewThread = {
  id: ReviewId;
  kind: ReviewThreadKind;
  state: ReviewThreadState;
  anchor: ReviewAnchor;
  /** entries[0] is the note itself; its `edited` is when its text, kind or anchor last changed. */
  entries: ReviewEntry[];
  /**
   * When the agent said it started on the thread (`studio review start`), so the reviewer sees it being worked on.
   * The agent's next reply clears it; reviewThreadWorkedOn ignores one gone stale, so a dead agent leaves no spinner.
   */
  working?: { at: string };
};

/** A commit as the CLI resolves `--commit HEAD`: hashes, so it stays meaningful after the branch moves. */
export type ReviewEntryCommit = { engine: string; workspace?: string };

export type ReviewEntry = {
  author: ReviewAuthor;
  text: string;
  at: string;
  /** On the note itself (entries[0]) once its text, kind or anchor changed after `at`: when (ISO). */
  edited?: string;
  commit?: ReviewEntryCommit;
  /**
   * The render the agent says shows the fix, by its path and the hash of its bytes then. A slice (render --scene) is
   * laid into the cut over its frames where it fits (render-splice.ts); a cut replaces the one open.
   */
  render?: ReviewEntryRender;
  transition?: Exclude<ReviewThreadState, 'open'>;
  /** An agent's question: the thread waits on the reviewer. */
  asks?: true;
};

/** A render a reply points at: its path in the project and its bytes' hash, as `writtenOn` names a note's. */
export type ReviewEntryRender = { path: string; hash: string };

/** 0–1 across the frame. */
export type ReviewPoint = { x: number; y: number };
/** A drawing on the frame, in 0–1 frame coordinates; `ellipse` radii are fractions of the frame's width and height. */
export type ReviewMark =
  | { kind: 'arrow'; from: ReviewPoint; to: ReviewPoint }
  | { kind: 'ellipse'; c: ReviewPoint; rx: number; ry: number }
  | { kind: 'path'; points: ReviewPoint[] };

/** One repository's commit, and whether its working tree had changes then: the render snapshot's `source` halves. */
export type ReviewSourceCommit = { commit: string; dirty: boolean };
/** What a render was made from, copied from its snapshot. */
export type ReviewRenderSource = { engine: ReviewSourceCommit; workspace: ReviewSourceCommit | null };

/** The render a note was written on. Never rewritten, so a carried note can't pass for one written on this render. */
export type ReviewWrittenOn = { path: string; hash: string; commit?: ReviewRenderSource };

/**
 * What a thread is about. `image` is the frame as the reviewer saw it, marks burned in (`review/frames/<id>.jpg|png`
 * in the project); a thread an agent opens has none. A video note's `frame` is on its `writtenOn` render's own clock.
 */
export type ReviewAnchor = { tuning?: TuningNoteContext; tuningDecision?: ReviewId } & (
  | {
    on: 'video'; writtenOn: ReviewWrittenOn; frame: number; end?: number; point?: ReviewPoint; marks?: ReviewMark[];
    cue?: string; moment?: ReviewMoment; image?: string;
  }
  | { on: 'still'; writtenOn: ReviewWrittenOn; point?: ReviewPoint; marks?: ReviewMark[]; cell?: string; image?: string }
  | ReviewPlanAnchor
  /** `at`: seconds into a sound or video candidate on the decision's shared transport, where the note was written. */
  | { on: 'decision'; decision: ReviewId; candidate?: string; at?: number; point?: ReviewPoint; marks?: ReviewMark[]; image?: string }
  | { on: 'project' });

/** Which part of the plan a note is on: a brief section, a scene row's cell, one of its lines, or a left-out item. */
export type ReviewPlanField = 'brief' | 'scene' | 'onScreen' | 'motion' | 'reads' | 'line' | 'leftOut';

/**
 * A note on the plan (storyboard.ts), anchored by quoted words rather than positions, so it is found again after the
 * line is edited around it (review-plan.ts). `was` is its field's whole text when written (reviewPlanFieldText), so
 * every surface shows what changed since; a note on a whole scene has none. `section` names a `brief` note's heading.
 */
export type ReviewPlanAnchor = {
  on: 'plan'; scene?: string; section?: string; field: ReviewPlanField; line?: string; text?: string; was?: string;
};

/**
 * A stretch of a library item, in item seconds: played from the library with sound and picture, never copied into
 * the project, so a project refers to footage by item and range.
 */
export type ReviewLibraryRange = { item: string; from: number; to: number };

export type ReviewCandidate = {
  /** 'a', 'b', … */
  key: string;
  label: string;
  /** Project-relative; `hash` is its bytes' when posted, so a file changed since shows as stale. */
  media?: { path: string; kind: ReviewMediaKind | 'audio'; hash: string };
  library?: ReviewLibraryRange;
  /** The words of a text candidate; of a library range, what's said in it. */
  text?: string;
  /** Model, seed, cost, voice, prompt: shown as is. */
  meta: Readonly<Record<string, string | number>>;
  verdict?: 'pick' | 'reject';
};

/** Whether a candidate plays over time (a video, audio or a library range), so it's heard on the clock. */
export const reviewCandidateIsTimed = ({ media, library }: ReviewCandidate) => library !== undefined || (media !== undefined && media.kind !== 'still');

/** A scene of the storyboard, by id, and optionally one of its lines. */
export type ReviewDecisionAbout = { scene: string; line?: string };

export type ReviewDecision = {
  id: ReviewId;
  topic: string;
  question: string;
  choose: 'one' | 'many';
  tuning?: ReviewTuningRecord;
  /** Withdrawn: the agent took it back unanswered, superseded say; it leaves the reviewer's queue. */
  state: 'open' | 'decided' | 'withdrawn';
  /** When it was first posted (ISO); a re-post keeps it. */
  at: string;
  /** What in the story it's for, so the decisions queue walks them in story order and shows the line it's about. */
  about?: ReviewDecisionAbout;
  candidates: ReviewCandidate[];
  /** The reviewer's sign-off. */
  decided?: { picks: string[]; at: string; tuning?: ReviewTuningSignature };
  /** Why and when it was taken back unanswered. */
  withdrawn?: { at: string; reason?: string };
};

/**
 * A plan sign-off is per scene and holds the scene's storyboardSceneHash, so an edited scene reads as stale while the
 * others stay signed, and its fields' texts as signed (reviewPlanSceneTexts), so a stale scene shows what changed.
 */
export type ReviewSignoff =
  | { on: 'plan'; scene: string; hash: string; texts: Record<string, string>; at: string }
  | { on: 'render'; path: string; hash: string; rung?: SceneRung; at: string; tuning?: ReviewTuningSignature };

export const emptyReviewFile = (): ReviewFile => ({ revision: '', threads: [], decisions: [], signoffs: [] });

/** A new id is six of these, the first a letter: never all digits, so it can't be read as an older review's number. */
const REVIEW_ID_LETTERS = 'abcdefghijklmnopqrstuvwxyz', REVIEW_ID_CHARS = `${REVIEW_ID_LETTERS}0123456789`;
const NEW_REVIEW_ID = /^[a-z][a-z0-9]{5}$/;

/** How many random bytes a new id is made of, one per character. */
export const REVIEW_ID_BYTES = 6;

/**
 * A new thread's or decision's id from REVIEW_ID_BYTES random bytes: random, so two branches' reviews merge without two
 * things named alike. The caller draws the bytes (newReviewId in the engine), keeping this pure.
 */
export function reviewIdOfBytes(bytes: Uint8Array): ReviewId {
  return [...bytes].map((b, i) => (i === 0 ? REVIEW_ID_LETTERS[b % 26] : REVIEW_ID_CHARS[b % 36])).join('');
}

/** Whether `id` is one reviewIdOfBytes could have made: what a client may name a thing it opens. */
export const reviewIdIsNew = (id: string) => NEW_REVIEW_ID.test(id);

/** Whether `id` names a thread or decision in any review, old numbered ones included: what a command may refer to. */
export const reviewIdIsWellFormed = (id: string) => NEW_REVIEW_ID.test(id) || /^[1-9]\d*$/.test(id);

/** When the note itself (entries[0]) last changed: what an edit names to say which version it was written over. */
export const reviewNoteVersionOf = (thread: Pick<ReviewThread, 'entries'>) => thread.entries[0].edited ?? thread.entries[0].at;

/** Threads in the order they were opened, ties by id: the order every list falls back on. */
export const compareReviewThreadsByOpening = (a: Pick<ReviewThread, 'id' | 'entries'>, b: Pick<ReviewThread, 'id' | 'entries'>) =>
  a.entries[0].at.localeCompare(b.entries[0].at) || a.id.localeCompare(b.id, undefined, { numeric: true });

/**
 * Every render hash the review points at: the renders notes were written on, the renders replies say show a fix, and
 * decision candidates' files. A render archive keeps these whatever its age.
 */
export function reviewReferencedHashes(file: ReviewFile): Set<string> {
  return new Set([
    ...file.threads.flatMap(({ anchor }) => (anchor.on === 'video' || anchor.on === 'still' ? [anchor.writtenOn.hash] : [])),
    ...file.threads.flatMap(({ entries }) => entries.flatMap((e) => (e.render ? [e.render.hash] : []))),
    ...file.decisions.flatMap((d) => d.candidates.flatMap((c) => (c.media ? [c.media.hash] : []))),
  ]);
}

/** A file the review ties to: its path in the project and the hash of its bytes then. */
export type ReviewFileRef = { path: string; hash: string };

/** The files a thread (its note's and replies' renders), decision (its candidates') or sign-off (a render's) is about. */
export function reviewRecordFileRefsOf(record: ReviewThread | ReviewDecision | ReviewSignoff): ReviewFileRef[] {
  if ('entries' in record) {
    const { anchor } = record;
    const own = anchor.on === 'video' || anchor.on === 'still' ? [{ path: anchor.writtenOn.path, hash: anchor.writtenOn.hash }] : [];
    return [...own, ...record.entries.flatMap((e) => (e.render ? [{ path: e.render.path, hash: e.render.hash }] : []))];
  }
  if ('candidates' in record) return record.candidates.flatMap((c) => (c.media ? [{ path: c.media.path, hash: c.media.hash }] : []));
  return record.on === 'render' ? [{ path: record.path, hash: record.hash }] : [];
}

/** How long a `working` mark holds without a reply: long enough for a render, short enough that a dead agent's clears. */
export const REVIEW_WORKING_STALE_MS = 30 * 60_000;

/** Until when the agent is on `thread`, as epoch ms, or null when it isn't (never said, replied since, or gone stale). */
export function reviewThreadWorkingUntil(thread: Pick<ReviewThread, 'state' | 'working'>, now: number): number | null {
  if (!thread.working || thread.state === 'resolved') return null;
  const until = Date.parse(thread.working.at) + REVIEW_WORKING_STALE_MS;
  return until > now ? until : null;
}

/**
 * A thread's state as every surface marks it, one tone per thread: resolved and `keep` wait on no one; an agent's
 * question (even on an addressed note) and a fix to verify wait on the reviewer; open and reopened on the agent.
 */
export type ReviewThreadTone = 'open' | 'addressed' | 'asks' | 'keep' | 'resolved';

export function reviewThreadTone(thread: Pick<ReviewThread, 'kind' | 'state' | 'entries'>): ReviewThreadTone {
  if (thread.state === 'resolved') return 'resolved';
  if (thread.kind === 'keep') return 'keep';
  if (thread.entries.at(-1)?.asks) return 'asks';
  return thread.state === 'addressed' ? 'addressed' : 'open';
}

/** Each tone's glyph and the word its tooltip says, the same on every surface. */
export const REVIEW_THREAD_TONES: Readonly<Record<ReviewThreadTone, { glyph: string; word: string }>> = {
  open: { glyph: '●', word: 'open' },
  addressed: { glyph: '◐', word: 'addressed, to verify' },
  asks: { glyph: '?', word: 'agent asks' },
  keep: { glyph: '◇', word: 'keep' },
  resolved: { glyph: '✓', word: 'resolved' },
};

/** How many of `threads` are in each tone. */
export function countReviewThreadTones(threads: readonly Pick<ReviewThread, 'kind' | 'state' | 'entries'>[]): Record<ReviewThreadTone, number> {
  const counts: Record<ReviewThreadTone, number> = { open: 0, addressed: 0, asks: 0, keep: 0, resolved: 0 };
  for (const thread of threads) counts[reviewThreadTone(thread)]++;
  return counts;
}
