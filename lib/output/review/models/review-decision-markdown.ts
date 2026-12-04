// review-decision-markdown.ts: a project's decisions as the markdown `studio review decisions` and `watch` hand an
// agent: the question and the scene and line it's for, each candidate with its file (from the repo root, so it can be
// Read from anywhere) and meta, the reviewer's verdicts and, once signed off, the picks.
import type { ReviewCandidate, ReviewDecision } from './review-threads.ts';
import { formatReviewClockRange } from './review-timeline-geometry.ts';

export function formatReviewDecisionsMarkdown(project: string, decisions: readonly ReviewDecision[]): string {
  return decisions.map((d) => formatReviewDecision(project, d)).join('\n\n');
}

function formatReviewDecision(project: string, decision: ReviewDecision): string {
  const signed = decision.decided && `signed off: ${decision.decided.picks.length ? `picks ${decision.decided.picks.join(', ')}` : 'none picked'}`
    || decision.withdrawn && `withdrawn${decision.withdrawn.reason ? `: ${decision.withdrawn.reason}` : ''}`;
  return [
    `### #${decision.id} decision \`${decision.topic}\` · ${decision.state} · choose ${decision.choose}${aboutOf(decision)}`,
    decision.question,
    decision.candidates.map((c) => formatReviewCandidate(project, c)).join('\n'),
    ...(signed ? [signed] : []),
  ].join('\n\n');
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
