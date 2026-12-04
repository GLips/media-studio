// review-decision-markdown.ts: a project's decisions as the markdown `studio review decisions` and `watch` hand an
// agent: the question and the scene and line it's for, each candidate with its file (from the repo root, so it can be
// Read from anywhere) and meta, the reviewer's verdicts and, once signed off, the picks, then every note the reviewer
// left on it that is still open, quoted whole: the picks alone never read as approval while a note stands.
import { reviewDecisionOpenNotes } from './review-decisions.ts';
import type { ReviewCandidate, ReviewDecision, ReviewThread } from './review-threads.ts';
import { formatReviewClock, formatReviewClockRange } from './review-timeline-geometry.ts';

/** `threads` is every thread in the review file, so each decision finds its own open notes. */
export function formatReviewDecisionsMarkdown(project: string, decisions: readonly ReviewDecision[], threads: readonly ReviewThread[]): string {
  return decisions.map((d) => formatReviewDecision(project, d, reviewDecisionOpenNotes(d, threads))).join('\n\n');
}

/** `with 1 open note` for a judged decision that still has notes standing, else nothing. */
export function formatReviewDecisionOpenNoteCount(count: number): string {
  return count ? ` with ${count} open note${count === 1 ? '' : 's'}` : '';
}

function formatReviewDecision(project: string, decision: ReviewDecision, notes: readonly ReviewThread[]): string {
  const withNotes = formatReviewDecisionOpenNoteCount(notes.length);
  const signed = decision.decided && `signed off${withNotes}: ${decision.decided.picks.length ? `picks ${decision.decided.picks.join(', ')}` : 'none picked'}`
    || decision.withdrawn && `withdrawn${decision.withdrawn.reason ? `: ${decision.withdrawn.reason}` : ''}`;
  return [
    `### #${decision.id} decision \`${decision.topic}\` · ${decision.state} · choose ${decision.choose}${aboutOf(decision)}`,
    decision.question,
    decision.candidates.map((c) => formatReviewCandidate(project, c)).join('\n'),
    ...(signed ? [signed] : []),
    ...notes.map((note) => formatDecisionNote(project, note)),
  ].join('\n\n');
}

/** `open note #zrmhc9 fix · open · on b at 0:02.62:` then its text and replies' count, and the command that prints it whole. */
function formatDecisionNote(project: string, note: ReviewThread): string {
  const { anchor } = note;
  const where = anchor.on === 'decision'
    ? [anchor.candidate ? ` · on ${anchor.candidate}` : '', anchor.at === undefined ? '' : ` at ${formatReviewClock(anchor.at)}`].join('')
    : '';
  const replies = note.entries.length - 1;
  return [
    `**open note #${note.id}** ${note.kind} · ${note.state}${where}${replies ? ` · ${replies} repl${replies === 1 ? 'y' : 'ies'}` : ''} → studio review notes ${project} --id ${note.id}`,
    ...note.entries[0].text.trim().split('\n').map((line) => (line ? `> ${line}` : '>')),
  ].join('\n');
}

/** ` · for scene hook, line intro`, as `decide --scene --line` gave it. */
function aboutOf({ about }: ReviewDecision): string {
  if (!about) return '';
  return ` · for scene ${about.scene}${about.line === undefined ? '' : `, line ${about.line}`}`;
}

function formatReviewCandidate(project: string, candidate: ReviewCandidate): string {
  const { media, library } = candidate;
  const range = library && `library ${library.item} ${formatReviewClockRange(library.from, library.to)}${candidate.text ? `: "${candidate.text}"` : ''}`;
  const what = media ? `work/projects/${project}/${media.path} \`${media.hash}\`` : range ?? `"${candidate.text ?? ''}"`;
  const meta = Object.entries(candidate.meta).map(([k, v]) => `${k} ${v}`);
  return [`- ${candidate.key} ${candidate.label} — ${what}`, ...meta, ...(candidate.verdict ? [`**${candidate.verdict}**`] : [])].join(' · ');
}
