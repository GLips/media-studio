// review-ops.ts: every change to a project's review, as an op. The page and the CLI both send ops, and the engine
// applies them to the newest records under its lock (lib/output/review/engine/review-file.ts), so two writers never
// clobber each other: ops name threads by id and re-apply onto whatever landed first. The one true conflict is an edit
// to a note edited since it was loaded. An op opening a thread or decision carries its id, so the page's guess agrees.
//
// Who may do what is checked here, not by the channel: the agent opens, starts on, replies, asks, marks addressed and
// hands the plan over; only the reviewer resolves, reopens, deletes, picks, and signs off or takes a sign-off back.
import {
  emptyReviewFile, reviewIdIsNew, reviewRecordFileRefsOf, reviewIdIsWellFormed, reviewNoteVersionOf, type ReviewAnchor, type ReviewAuthor, type ReviewCandidate, type ReviewDecision,
  type ReviewEntry, type ReviewEntryCommit, type ReviewEntryRender, type ReviewFile, type ReviewFileRef, type ReviewId, type ReviewSignoff, type ReviewThread, type ReviewThreadKind,
  type ReviewWrittenOn,
} from './review-threads.ts';

/** The render a new note is on, before the engine adds the commit its snapshot records. */
export type ReviewRenderRef = Pick<ReviewWrittenOn, 'path' | 'hash'>;

type UnstampedAnchor<A> = A extends { writtenOn: ReviewWrittenOn } ? Omit<A, 'writtenOn' | 'image'> & { writtenOn: ReviewRenderRef } : A extends { on: 'decision' } ? Omit<A, 'image'> : A;
/** An anchor as a client sends it: the image travels as the op's bytes and the commit is filled from the snapshot. */
export type NewAnchor = UnstampedAnchor<ReviewAnchor>;

export type NewDecision = Pick<ReviewDecision, 'topic' | 'question' | 'choose' | 'about'> & { candidates: Omit<ReviewCandidate, 'verdict'>[] };

/**
 * One change. `image` is the frame as composed in the browser. `thread.add`'s `id` is one reviewIdOfBytes made, on the client.
 * `thread.edit`'s `ifNote` is the note's version (reviewNoteVersionOf) the editor loaded: it conflicts only when the
 * note itself changed after that, not on a reply. `decision.put`'s `id` is used unless it re-posts an open topic.
 */
export type ReviewOp =
  | { op: 'thread.add'; id: ReviewId; kind: ReviewThreadKind; anchor: NewAnchor; text: string; image?: Uint8Array }
  | { op: 'thread.edit'; id: ReviewId; ifNote: string; text?: string; kind?: ReviewThreadKind; anchor?: Partial<NewAnchor>; image?: Uint8Array }
  | {
    op: 'thread.reply'; id: ReviewId; text: string; transition?: ReviewEntry['transition']; asks?: true; commit?: ReviewEntryCommit;
    render?: ReviewEntryRender;
  }
  | { op: 'thread.resolveAddressed'; ids: ReviewId[] }
  | { op: 'thread.working'; ids: ReviewId[] }
  | { op: 'thread.takeBack'; id: ReviewId }
  | { op: 'thread.delete'; id: ReviewId }
  | { op: 'thread.restore'; thread: ReviewThread; image?: Uint8Array }
  | { op: 'decision.put'; id: ReviewId; decision: NewDecision }
  | { op: 'decision.verdict'; id: ReviewId; candidate: string; verdict: 'pick' | 'reject' | null }
  | { op: 'decision.close'; id: ReviewId }
  | { op: 'decision.withdraw'; id: ReviewId; reason?: string }
  | { op: 'signoff'; signoff: ReviewSignoff }
  | { op: 'signoff.takeBack'; scene: string }
  | { op: 'plan.handover' };

/** The review after the ops, and the frame images to write and delete (project-relative) with it. `changed` holds ids. */
export type ReviewOpsApplied = { file: ReviewFile; writes: { path: string; bytes: Uint8Array }[]; deletes: string[]; changed: ReviewId[] };
/** A stale `thread.edit`: nothing was applied, and `conflict` is the note as it stands. */
export type ReviewOpsConflict = { conflict: ReviewThread };

export type ReviewOpsContext = { author: ReviewAuthor; now: string; writtenOnOf: (render: ReviewRenderRef) => ReviewWrittenOn };

/** An op its author may not make, or that the file can't take; the message is a sentence for the person who sent it. */
export class ReviewOpRefused extends Error {
  override readonly name = 'ReviewOpRefused';
}

type Applying = ReviewOpsContext & {
  file: ReviewFile;
  writes: Map<string, Uint8Array>;
  deletes: Set<string>;
  changed: Set<ReviewId>;
};

const fileRefKey = (ref: ReviewFileRef) => `${ref.hash}:${ref.path}`;

/**
 * The files a batch ties review state to: those of every thread and decision it changed and every sign-off it added.
 * `firstTied` are those nothing in `before` named; the rest the review already depended on.
 */
export function reviewOpsFileTiesOf(before: ReviewFile, applied: ReviewOpsApplied): { tied: ReviewFileRef[]; firstTied: ReviewFileRef[] } {
  const changed = new Set(applied.changed), { file } = applied;
  const signed = new Set(before.signoffs.flatMap(reviewRecordFileRefsOf).map(fileRefKey));
  const tied = new Map([
    ...[...file.threads, ...file.decisions].filter((r) => changed.has(r.id)).flatMap(reviewRecordFileRefsOf),
    ...file.signoffs.flatMap(reviewRecordFileRefsOf).filter((ref) => !signed.has(fileRefKey(ref))),
  ].map((ref) => [fileRefKey(ref), ref]));
  const known = new Set([...before.threads, ...before.decisions, ...before.signoffs].flatMap(reviewRecordFileRefsOf).map(fileRefKey));
  return { tied: [...tied.values()], firstTied: [...tied.values()].filter((ref) => !known.has(fileRefKey(ref))) };
}

/**
 * Applies `ops` in order, all or none: a refusal throws ReviewOpRefused and a stale edit returns the conflict, either
 * leaving `file` as it was. The result's `revision` is the input's: the store digests what it writes.
 */
export function applyReviewOpsToFile(file: ReviewFile, ops: readonly ReviewOp[], context: ReviewOpsContext): ReviewOpsApplied | ReviewOpsConflict {
  const at: Applying = { ...context, file: structuredClone(file), writes: new Map(), deletes: new Set(), changed: new Set() };
  for (const op of ops) {
    const conflict = applyReviewOp(at, op);
    if (conflict) return { conflict: file.threads.find((t) => t.id === conflict.id) ?? conflict };
  }
  return { file: at.file, writes: [...at.writes].map(([path, bytes]) => ({ path, bytes })), deletes: [...at.deletes], changed: [...at.changed] };
}

/**
 * The time to stamp a write to `file` with: `wall`, or a millisecond past the review's latest stamp when the clock hasn't moved past it: within one review every
 * write stamps strictly later than the last, so ordering by time is the order things were written. Only records from
 * branches merged in can still tie, and those were written concurrently.
 */
export function reviewStampAfter(file: ReviewFile, wall: string): string {
  const stamps = [
    ...file.threads.flatMap((t) => [...t.entries.flatMap((e) => [e.at, e.edited ?? '']), t.working?.at ?? '']),
    ...file.decisions.flatMap((d) => [d.at, d.decided?.at ?? '', d.withdrawn?.at ?? '', d.tuning?.operations.at(-1)?.at ?? '']),
    ...file.signoffs.map((s) => s.at),
    file.planHandover?.at ?? '',
  ];
  const latest = stamps.reduce((a, b) => (b > a ? b : a), '');
  return latest && latest >= wall ? new Date(Date.parse(latest) + 1).toISOString() : wall;
}

/** Returns the thread a stale edit conflicts with, else nothing. */
function applyReviewOp(at: Applying, op: ReviewOp): ReviewThread | undefined {
  switch (op.op) {
    case 'thread.edit': return editReviewThread(at, op);
    case 'thread.add': addReviewThread(at, op); break;
    case 'thread.reply': replyToReviewThread(at, op); break;
    case 'thread.resolveAddressed': resolveAddressedReviewThreads(at, op.ids); break;
    case 'thread.working': markReviewThreadsWorking(at, op.ids); break;
    case 'thread.takeBack': takeBackReviewTransition(at, op.id); break;
    case 'thread.delete': deleteReviewThread(at, op.id); break;
    case 'thread.restore': restoreReviewThread(at, op.thread, op.image); break;
    case 'decision.put': putReviewDecision(at, op.id, op.decision); break;
    case 'decision.verdict': setReviewVerdict(at, op); break;
    case 'decision.close': closeReviewDecision(at, op.id); break;
    case 'decision.withdraw': withdrawReviewDecision(at, op.id, op.reason); break;
    case 'signoff': signOffReview(at, op.signoff); break;
    case 'signoff.takeBack': takeBackPlanSignoff(at, op.scene); break;
    case 'plan.handover': handOverReviewPlan(at); break;
  }
  return undefined;
}

const refuse = (sentence: string): never => { throw new ReviewOpRefused(sentence); };
const reviewerOnly = (at: Applying, what: string) => { if (at.author !== 'reviewer') refuse(`only the reviewer ${what}`); };

function threadOf(at: Applying, id: ReviewId): ReviewThread {
  return at.file.threads.find((t) => t.id === id) ?? refuse(`there's no thread #${id}`);
}

function openDecisionOf(at: Applying, id: ReviewId): ReviewDecision {
  const decision = at.file.decisions.find((d) => d.id === id) ?? refuse(`there's no decision #${id}`);
  if (decision.tuning) refuse('use the tuning round to change these settings');
  return decision.state === 'open' ? decision : refuse(`decision #${id} is ${decision.state}`);
}

// A PNG starts with \x89PNG; the browser sends PNG only for a transparent render, JPEG otherwise.
const isPng = (bytes: Uint8Array) => bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
const frameImagePathOf = (id: ReviewId, bytes: Uint8Array) => `review/frames/${id}.${isPng(bytes) ? 'png' : 'jpg'}`;

function writeFrameImage(at: Applying, path: string, bytes: Uint8Array) {
  at.deletes.delete(path);
  at.writes.set(path, bytes);
}

function deleteFrameImage(at: Applying, path: string | undefined) {
  if (!path) return;
  at.writes.delete(path);
  at.deletes.add(path);
}

/** A video or still anchor's `image`, read across the anchor union. */
const imageOf = (anchor: ReviewAnchor) => (anchor.on === 'video' || anchor.on === 'still' || anchor.on === 'decision' ? anchor.image : undefined);

function stampedAnchorOf(at: Applying, anchor: NewAnchor, image: string | undefined): ReviewAnchor {
  if (anchor.on === 'video' || anchor.on === 'still') return { ...anchor, writtenOn: at.writtenOnOf(anchor.writtenOn), ...(image && { image }) };
  if (anchor.on === 'decision' && !at.file.decisions.some((d) => d.id === anchor.decision)) refuse(`there's no decision #${anchor.decision}`);
  if (anchor.on === 'decision' && anchor.tuning) return { ...anchor, ...(image && { image }) };
  if (image) refuse('this note cannot hold a frame image');
  return anchor;
}

function touch(at: Applying, thread: ReviewThread) {
  at.changed.add(thread.id);
}

/** Refuses a new id a client sent that isn't one reviewIdOfBytes makes, or that something in the review already has. */
function refuseTakenId(at: Applying, id: ReviewId) {
  if (!reviewIdIsNew(id)) refuse(`${id} isn't a new review id (six letters and digits, a letter first)`);
  if (at.file.threads.some((t) => t.id === id) || at.file.decisions.some((d) => d.id === id)) refuse(`#${id} is taken`);
}

function addReviewThread(at: Applying, op: Extract<ReviewOp, { op: 'thread.add' }>) {
  if (!op.text.trim()) refuse('a note needs text');
  const { id } = op;
  refuseTakenId(at, id);
  const image = op.image && frameImagePathOf(id, op.image);
  // An agent opens a thread only to ask something, so it starts waiting on the reviewer.
  const entry: ReviewEntry = { author: at.author, text: op.text, at: at.now, ...(at.author === 'agent' && { asks: true as const }) };
  const thread: ReviewThread = { id, kind: op.kind, state: 'open', anchor: stampedAnchorOf(at, op.anchor, image), entries: [entry] };
  if (op.image && image) writeFrameImage(at, image, op.image);
  at.file.threads.push(thread);
  at.changed.add(id);
}

function editReviewThread(at: Applying, op: Extract<ReviewOp, { op: 'thread.edit' }>): ReviewThread | undefined {
  const thread = threadOf(at, op.id), note = thread.entries[0];
  if (note.author !== at.author) refuse(`only its author edits #${op.id}; reply to it instead`);
  if (reviewNoteVersionOf(thread) !== op.ifNote) return thread;
  if (op.text !== undefined) {
    if (!op.text.trim()) refuse('a note needs text');
    note.text = op.text;
  }
  if (op.kind) thread.kind = op.kind;
  const before = imageOf(thread.anchor);
  if (op.anchor) {
    if (op.anchor.on !== undefined && op.anchor.on !== thread.anchor.on) refuse(`#${op.id} is on the ${thread.anchor.on}: a new place needs a new note`);
    const writtenOn = 'writtenOn' in op.anchor && op.anchor.writtenOn ? { writtenOn: at.writtenOnOf(op.anchor.writtenOn) } : {};
    // SAFETY: `on` matched above, so the patch's fields belong to the anchor's own variant.
    thread.anchor = { ...thread.anchor, ...op.anchor, ...writtenOn } as ReviewAnchor;
  }
  if (op.image) {
    const anchor = thread.anchor;
    if (anchor.on !== 'video' && anchor.on !== 'still' && !(anchor.on === 'decision' && anchor.tuning)) return refuse('only a note on a video or a still has a frame image');
    const image = frameImagePathOf(thread.id, op.image);
    thread.anchor = { ...anchor, image };
    if (before !== image) deleteFrameImage(at, before);
    writeFrameImage(at, image, op.image);
  }
  note.edited = at.now;
  touch(at, thread);
  return undefined;
}

function replyToReviewThread(at: Applying, op: Extract<ReviewOp, { op: 'thread.reply' }>) {
  const thread = threadOf(at, op.id);
  let transition = op.transition;
  if (at.author === 'agent') {
    if (transition === 'resolved' || transition === 'reopened') refuse(`only the reviewer resolves or reopens #${op.id}; reply --addressed once it's fixed`);
    if (transition && op.asks) refuse('a reply either asks or marks the note addressed, not both');
    if (transition === 'addressed' && thread.kind === 'keep') refuse(`#${op.id} is a keep: a standing constraint, with nothing to address`);
    // Addressed again is a fresh fix (a new render after more thought) on a note still waiting on the reviewer.
    if (transition === 'addressed' && thread.state === 'resolved') refuse(`#${op.id} is resolved already`);
  } else {
    if (transition === 'addressed') refuse('the agent marks a note addressed; resolve it instead');
    if (op.asks) refuse('a question from the reviewer is a note of kind question');
    // Answering an addressed note means it isn't done.
    if (!transition && thread.state === 'addressed') transition = 'reopened';
    const moves = transition === 'resolved' ? thread.state !== 'resolved' : transition === 'reopened' && (thread.state === 'addressed' || thread.state === 'resolved');
    if (!moves) transition = undefined;
  }
  if (!op.text.trim() && !transition) refuse('a reply needs text');
  if (op.render) refuseReplyRender(op.render);
  thread.entries.push({
    author: at.author, text: op.text, at: at.now,
    ...(op.commit && { commit: op.commit }), ...(op.render && { render: op.render }), ...(transition && { transition }), ...(op.asks && { asks: true as const }),
  });
  if (transition) thread.state = transition;
  // The agent's word on a thread is the end of working on it, whatever the reply says.
  if (at.author === 'agent') delete thread.working;
  touch(at, thread);
}

/** The agent says it has started on `ids`: marked until its next reply on each, or until the mark goes stale. */
function markReviewThreadsWorking(at: Applying, ids: readonly ReviewId[]) {
  if (at.author !== 'agent') refuse('only the agent starts on a note');
  for (const id of ids) {
    const thread = threadOf(at, id);
    if (thread.state === 'resolved') refuse(`#${id} is resolved already`);
    if (thread.kind === 'keep') refuse(`#${id} is a keep: a standing constraint, with nothing to work on`);
    thread.working = { at: at.now };
    touch(at, thread);
  }
}

/** A render hash as renderFileStamp gives it: the first 10 hex digits of the file's SHA-256. */
const RENDER_HASH = /^[0-9a-f]{10}$/;

// The page opens a reply's render by its path, so it must be a plain path inside the project; the CLI and the page are
// both clients, so this is checked here, where every op lands. Normal form only (no `.`), so it matches the
// `render.path` its archived versions record.
function refuseReplyRender({ path, hash }: ReviewEntryRender) {
  if (path.startsWith('/') || path.split('/').some((part) => part === '' || part === '.' || part === '..')) refuse(`${path} isn't a render's path inside the project`);
  if (!RENDER_HASH.test(hash)) refuse(`${hash} isn't a render's hash (10 hex digits)`);
}

/** Resolves those of `ids` still addressed: the rest moved on since the reviewer looked, so they're left as they are. */
function resolveAddressedReviewThreads(at: Applying, ids: readonly ReviewId[]) {
  reviewerOnly(at, 'resolves notes');
  for (const thread of at.file.threads) {
    if (!ids.includes(thread.id) || thread.state !== 'addressed') continue;
    thread.entries.push({ author: at.author, text: '', at: at.now, transition: 'resolved' });
    thread.state = 'resolved';
    touch(at, thread);
  }
}

/**
 * Undoes the reviewer's bare resolve or reopen, the thread's last entry: the entry goes and the state is the one the
 * entries before it left. Anything said since (an agent's reply) means the moment has passed, and nothing changes.
 */
function takeBackReviewTransition(at: Applying, id: ReviewId) {
  reviewerOnly(at, 'takes back a resolve or reopen');
  const thread = threadOf(at, id);
  const last = thread.entries.at(-1);
  if (!last || last.author !== 'reviewer' || !last.transition || last.text.trim() || thread.entries.length < 2) return;
  thread.entries.pop();
  thread.state = thread.entries.findLast((e) => e.transition)?.transition ?? 'open';
  touch(at, thread);
}

// Deleting a thread that's gone, or restoring one that's back, does nothing: two tabs can send the same.
function deleteReviewThread(at: Applying, id: ReviewId) {
  reviewerOnly(at, 'deletes notes');
  const thread = at.file.threads.find((t) => t.id === id);
  if (!thread) return;
  at.file.threads = at.file.threads.filter((t) => t !== thread);
  deleteFrameImage(at, imageOf(thread.anchor));
  at.changed.add(id);
}

// The image path is rebuilt from the id, never taken from the client: a later delete removes whatever path is stored.
function restoredAnchorOf(at: Applying, thread: ReviewThread, bytes: Uint8Array | undefined): ReviewAnchor {
  const anchor = thread.anchor;
  if (anchor.on !== 'video' && anchor.on !== 'still' && anchor.on !== 'decision') return anchor;
  const { image: _sent, ...rest } = anchor;
  if (!bytes || (anchor.on === 'decision' && !anchor.tuning)) return rest;
  const image = frameImagePathOf(thread.id, bytes);
  writeFrameImage(at, image, bytes);
  return { ...rest, image };
}

function restoreReviewThread(at: Applying, thread: ReviewThread, bytes: Uint8Array | undefined) {
  reviewerOnly(at, 'restores notes');
  if (at.file.threads.some((t) => t.id === thread.id)) return;
  if (!reviewIdIsWellFormed(thread.id)) refuse(`${thread.id} isn't a review id`);
  // A restored reply's render pins its hash in the archive (reviewReferencedHashes), so it's held to a reply's rules.
  for (const { render } of thread.entries) if (render) refuseReplyRender(render);
  at.file.threads.push({ ...thread, anchor: restoredAnchorOf(at, thread, bytes) });
  at.changed.add(thread.id);
}

/**
 * Posts a decision, or re-posts the open one on its topic: its candidates replaced, keeping the verdict on any the
 * reviewer already judged that come back unchanged.
 */
function putReviewDecision(at: Applying, newId: ReviewId, decision: NewDecision) {
  const keys = decision.candidates.map((c) => c.key);
  if (keys.length < 2) refuse('a decision needs two candidates or more');
  if (new Set(keys).size !== keys.length) refuse(`each candidate needs its own key: ${keys.join(', ')}`);
  const open = at.file.decisions.find((d) => d.topic === decision.topic && d.state === 'open');
  if (at.file.decisions.some((d) => d.topic === decision.topic && d.tuning)) refuse('this topic belongs to a tuning round');
  const verdictOf = (c: NewDecision['candidates'][number]) => {
    const sameRange = (o: ReviewCandidate) => o.library?.item === c.library?.item && o.library?.from === c.library?.from && o.library?.to === c.library?.to;
    const was = open?.candidates.find((o) => o.key === c.key && o.media?.hash === c.media?.hash && o.text === c.text && sameRange(o));
    return was?.verdict ? { verdict: was.verdict } : {};
  };
  const candidates = decision.candidates.map((c) => ({ ...c, ...verdictOf(c) }));
  // A round posted without its place keeps the one its topic last had, so it stays where it was in the reviewer's pass.
  const about = decision.about ?? at.file.decisions.findLast((d) => d.topic === decision.topic)?.about;
  const fields = { topic: decision.topic, question: decision.question, choose: decision.choose, ...(about && { about }), candidates };
  if (!open) refuseTakenId(at, newId);
  const id = open?.id ?? newId;
  const posted: ReviewDecision = { id, ...fields, state: 'open', at: open?.at ?? at.now };
  if (open) at.file.decisions = at.file.decisions.map((d) => (d === open ? posted : d));
  else at.file.decisions.push(posted);
  at.changed.add(id);
}

function setReviewVerdict(at: Applying, op: Extract<ReviewOp, { op: 'decision.verdict' }>) {
  reviewerOnly(at, 'picks and rejects candidates');
  const decision = openDecisionOf(at, op.id);
  const candidate = decision.candidates.find((c) => c.key === op.candidate) ?? refuse(`decision #${op.id} has no candidate ${op.candidate}`);
  // Choosing one: a pick takes the pick from whichever candidate had it.
  if (op.verdict === 'pick' && decision.choose === 'one') for (const c of decision.candidates) if (c.verdict === 'pick') delete c.verdict;
  if (op.verdict) candidate.verdict = op.verdict;
  else delete candidate.verdict;
  at.changed.add(decision.id);
}

function closeReviewDecision(at: Applying, id: ReviewId) {
  reviewerOnly(at, 'signs off a decision');
  const decision = openDecisionOf(at, id);
  const picks = decision.candidates.filter((c) => c.verdict === 'pick').map((c) => c.key);
  if (decision.choose === 'one' && picks.length === 0) refuse(`decision #${id} asks for one: pick a candidate before signing off`);
  decision.state = 'decided';
  decision.decided = { picks, at: at.now };
  at.changed.add(id);
}

// Either side may withdraw: the agent takes back what it posted, the reviewer dismisses one gone stale.
function withdrawReviewDecision(at: Applying, id: ReviewId, reason: string | undefined) {
  const decision = openDecisionOf(at, id);
  decision.state = 'withdrawn';
  decision.withdrawn = { at: at.now, ...(reason && { reason }) };
  at.changed.add(id);
}

/** A sign-off replaces the last on the same thing: a plan scene, or a render's path. */
function signOffReview(at: Applying, signoff: ReviewSignoff) {
  reviewerOnly(at, 'signs off');
  const same = (s: ReviewSignoff) => (s.on === 'plan' ? signoff.on === 'plan' && s.scene === signoff.scene : signoff.on === 'render' && s.path === signoff.path);
  at.file.signoffs = [...at.file.signoffs.filter((s) => !same(s)), signoff];
}

// Taking back a scene that isn't signed does nothing: two tabs can send the same.
function takeBackPlanSignoff(at: Applying, scene: string) {
  reviewerOnly(at, 'takes back a sign-off');
  at.file.signoffs = at.file.signoffs.filter((s) => !(s.on === 'plan' && s.scene === scene));
}

function handOverReviewPlan(at: Applying) {
  if (at.author !== 'agent') refuse('only the agent hands the plan over');
  at.file.planHandover = { at: at.now };
}

/**
 * Why `decision` won't take `ops` from the reviewer now (it's closed, nothing is picked), by the rules the engine
 * applies; null when it will. The decisions screen asks before it sends, and disables what would be refused.
 */
export function reviewDecisionRefusalOf(decision: ReviewDecision, ops: readonly ReviewOp[]): string | null {
  const file: ReviewFile = { ...emptyReviewFile(), decisions: [decision] };
  try {
    applyReviewOpsToFile(file, ops, { author: 'reviewer', now: decision.at, writtenOnOf: (render) => render });
    return null;
  } catch (error) {
    if (error instanceof ReviewOpRefused) return error.message;
    throw error;
  }
}
