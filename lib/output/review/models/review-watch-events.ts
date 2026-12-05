// review-watch-events.ts: what the reviewer did that a watch hasn't delivered, one event per act, as `studio review watch
// --follow` streams them: a line each, naming the thing, its state, where it is and the command that prints it whole.
// A harness that wakes on each line (Claude Code's Monitor) then wakes the agent once per act, with nothing to re-arm.
//
// Each act's key names it and its version, so a watch remembers what it delivered, not a time: a note a merged branch
// brings in reaches it however old. An edited note is a new version, read as `note`, as a new one is.
import { formatReviewDecisionOpenNoteCount } from './review-decision-markdown.ts';
import { reviewDecisionOpenNotes } from './review-decisions.ts';
import { formatReviewMomentPlace } from './review-moment.ts';
import { formatReviewPlanNoteWhere } from './review-plan.ts';
import type { ReviewAnchor, ReviewDecision, ReviewEntry, ReviewId, ReviewSignoff, ReviewThread, ReviewThreadState } from './review-threads.ts';

export type ReviewWatchEvent =
  | { kind: 'note' | 'reply' | 'reopen' | 'resolve'; at: string; id: ReviewId; state: ReviewThreadState; where: string; text: string }
  | {
    kind: 'verdicts' | 'decided'; at: string; id: ReviewId; question: string; picks: string[]; rejects: string[];
    /** The reviewer's notes on it still open, each with where it sits: a pick with these standing isn't approval. */
    openNotes: { id: ReviewId; where: string; text: string }[];
  }
  | { kind: 'landed'; at: string; id: ReviewId; revision: number }
  | { kind: 'signoff'; at: string; where: string };

/** How much of a note or reply a line quotes: enough to triage by, with the command for the rest. */
const REVIEW_WATCH_QUOTE_CHARS = 72;

function reviewAnchorWhere(anchor: ReviewAnchor): string {
  if (anchor.on === 'video') return anchor.moment ? formatReviewMomentPlace(anchor.moment) : `f${anchor.frame}`;
  if (anchor.on === 'still') return `still ${anchor.writtenOn.path}${anchor.cell ? ` · ${anchor.cell}` : ''}`;
  if (anchor.on === 'plan') return `plan · ${formatReviewPlanNoteWhere(anchor, { short: true })}`;
  if (anchor.on === 'decision') return `decision #${anchor.decision}${anchor.candidate ? ` · ${anchor.candidate}` : ''}`;
  return 'project';
}

const REVIEW_TRANSITION_ACTS = { resolved: 'resolve', reopened: 'reopen', addressed: 'reply' } as const;

/** What a reviewer's entry did: entries[0] is the note itself, the rest replies, some moving its state. */
function reviewEntryAct(entry: ReviewEntry, index: number) {
  if (index === 0) return 'note';
  return entry.transition ? REVIEW_TRANSITION_ACTS[entry.transition] : 'reply';
}

const quoted = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > REVIEW_WATCH_QUOTE_CHARS ? `${flat.slice(0, REVIEW_WATCH_QUOTE_CHARS)}…` : flat;
};

/** What a watch wakes on: the reviewer's notes and replies, decisions they judged, and their sign-offs. */
export type ReviewWatchSubjects = { threads: readonly ReviewThread[]; decisions: readonly ReviewDecision[]; signoffs: readonly ReviewSignoff[] };

/** One reviewer act, keyed by what it is and its version: a new key is something the watch hasn't delivered. */
export type ReviewWatchAct = { key: string; event: ReviewWatchEvent; thread?: ReviewThread; decision?: ReviewDecision; signoff?: ReviewSignoff };

const signoffWhere = (s: ReviewSignoff) => (s.on === 'plan' ? `plan · ${s.scene}` : `render ${s.path}${s.rung ? ` · ${s.rung}` : ''}`);

/**
 * Every act of the reviewer's in `review`, oldest first. The agent's own writes and `keep` threads are never acts:
 * nothing for it to do. A decision's act is its verdicts and state, so the agent re-posting a judged one is none.
 */
export function reviewWatchActsOf(review: ReviewWatchSubjects): ReviewWatchAct[] {
  const notes = review.threads.filter((t) => t.kind !== 'keep').flatMap((thread) => thread.entries.flatMap((entry, i): ReviewWatchAct[] => {
    if (entry.author !== 'reviewer') return [];
    const at = i === 0 ? entry.edited ?? entry.at : entry.at;
    const event: ReviewWatchEvent = { kind: reviewEntryAct(entry, i), at, id: thread.id, state: thread.state, where: reviewAnchorWhere(thread.anchor), text: quoted(entry.text) };
    return [{ key: `thread:${thread.id}:${i}:${at}`, event, thread }];
  }));
  const decisions = review.decisions.flatMap((decision): ReviewWatchAct[] => {
    const verdicts = decision.candidates.flatMap((c) => (c.verdict ? [`${c.key}=${c.verdict}`] : []));
    // A withdrawn decision is the agent's act, not the reviewer's: nothing to wake on.
    if (decision.state === 'withdrawn' || (decision.state === 'open' && !verdicts.length)) return [];
    const event: ReviewWatchEvent = {
      kind: decision.state === 'decided' ? 'decided' : 'verdicts', at: decision.decided?.at ?? decision.at, id: decision.id, question: quoted(decision.question),
      picks: decision.decided?.picks ?? decision.candidates.filter((c) => c.verdict === 'pick').map((c) => c.key),
      rejects: decision.candidates.filter((c) => c.verdict === 'reject').map((c) => c.key),
      openNotes: reviewDecisionOpenNotes(decision, review.threads).map((t) => ({ id: t.id, where: reviewAnchorWhere(t.anchor), text: quoted(t.entries[0].text) })),
    };
    return [{ key: `decision:${decision.id}:${decision.state}:${verdicts.join(',')}`, event, decision }];
  });
  const landings = review.decisions.flatMap((decision): ReviewWatchAct[] => {
    const last = decision.tuning?.operations.findLast(op => op.landed);
    if (!last) return [];
    return [{ key: `landed:${decision.id}:${last.revision}`, decision,
      event: { kind: 'landed', id: decision.id, at: last.at, revision: last.revision } }];
  });
  const signoffs = review.signoffs.map((signoff): ReviewWatchAct => (
    { key: `signoff:${signoffWhere(signoff)}:${signoff.at}`, event: { kind: 'signoff', at: signoff.at, where: signoffWhere(signoff) }, signoff }
  ));
  return [...notes, ...decisions, ...landings, ...signoffs].toSorted((a, b) => a.event.at.localeCompare(b.event.at));
}

/**
 * `#12 reopen · reopened · bar 3 (intro) · beat 2 · "still too soft" → studio review notes fodmap --id 12`: one
 * event as a line, a burst's in the order the reviewer acted.
 */
export function formatReviewWatchEvent(project: string, event: ReviewWatchEvent): string {
  switch (event.kind) {
    case 'landed': return `#${event.id} settings landed · revision ${event.revision} → studio review tune ${project}`;
    case 'signoff': return `signoff · ${event.where} → studio review notes ${project}`;
    case 'verdicts':
    case 'decided': {
      const verdicts = [event.picks.length && `picks ${event.picks.join(', ')}`, event.rejects.length && `rejects ${event.rejects.join(', ')}`].filter(Boolean).join(' · ');
      const what = `${event.kind === 'decided' ? 'decision signed off' : 'decision verdicts'}${formatReviewDecisionOpenNoteCount(event.openNotes.length)}`;
      const notes = event.openNotes.map((n) => ` · open note #${n.id} (${n.where}) "${n.text}"`).join('');
      return `#${event.id} ${what} · ${verdicts || 'none'} · "${event.question}"${notes} → studio review decisions ${project}`;
    }
    default: return `#${event.id} ${event.kind} · ${event.state} · ${event.where}${event.text ? ` · "${event.text}"` : ''} → studio review notes ${project} --id ${event.id}`;
  }
}
