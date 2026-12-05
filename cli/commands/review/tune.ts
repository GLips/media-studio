import { defineCommand, type ArgsDef } from 'citty';
import { refuseUnknownCommandFlags } from '../../command-flags.ts';
import { studioProjectArg } from '../../project-arg.ts';

const tuneArgs = {
  project: studioProjectArg,
  audit: { type: 'boolean', description: 'Sample every control at its extremes, check beat drags and pose handles, and fail narrow scalar ranges without a written exception' },
  round: { type: 'string', description: 'Post a round declaration from a JSON file. PNG paths are relative to that file.' },
  json: { type: 'boolean', description: 'Print complete snapshots, kept takes, pair answers, notes and signatures as JSON' },
} as const satisfies ArgsDef;

export const reviewTuneCommand = defineCommand({
  meta: { name: 'tune', description: 'Read the settings landed on each reviewed subject, including unsigned edits.',
    about: 'Use --json for the decisionId, current.revision and destination sourceEpoch. After editing source, post --round FILE containing {from,revision,epoch,changes:[{id,kind}]}. Kinds: retained, changed, added, retired, baked. A baked entry also supplies cue (shot or event name), previous and source (each {frame,png}). Capture the previous landing before editing. Optional pins: [{id,frame,png}] preserve old draft notes without an image. Omitted missing controls read “Removed this round”.' },
  args: tuneArgs,
  async run({ args, rawArgs }) {
    refuseUnknownCommandFlags(rawArgs, tuneArgs);
    const { basename, join } = await import('node:path');
    const { resolveStudioProject, STUDIO_PROJECTS_DIR } = await import('#lib/platform/project/engine/studio-project.ts');
    const { readReviewFile } = await import('#lib/output/review/engine/review-file.ts');
    const { formatReviewTuningHandoff, reviewTuningHandoff } = await import('#lib/output/review/models/review-tuning-handoff.ts');
    const dir = resolveStudioProject(args.project), project = basename(dir);
    if (args.audit) {
      if (args.round) throw new Error('Choose either --audit or --round');
      const { projectTuningAudit, formatTuningAudit } = await import('#lib/output/review/engine/project-tuning-audit.ts');
      const subjects = await projectTuningAudit(dir);
      console.log(args.json ? JSON.stringify(subjects, null, 2) : formatTuningAudit(subjects));
      return;
    }
    const file = readReviewFile(dir);
    // A copied review can still be read by path without claiming its source is present in this checkout.
    const local = dir === join(STUDIO_PROJECTS_DIR, project);
    const epoch = local ? (await import('#lib/output/render/engine/tuning-source-epoch.ts')).tuningSourceEpoch(project) : undefined;
    if (args.round) {
      if (!local) throw new Error('Post a round in the checkout that owns the tuned project');
      const { readRoundDeclaration } = await import('#lib/output/review/engine/review-round-declaration.ts');
      const { projectTuningReview } = await import('#lib/output/review/engine/project-tuning-review.ts');
      const { homeProjectLocation } = await import('#lib/output/review/engine/project-media.ts');
      const declaration = readRoundDeclaration(args.round);
      const prior = file.decisions.find(d => d.id === declaration.from)?.tuning;
      if (!prior) throw new Error('Unknown source decision. Read studio review tune for its ID.');
      await projectTuningReview(homeProjectLocation(project), { kind: 'declare', round: prior.current.round, declaration });
    }
    const rounds = reviewTuningHandoff(readReviewFile(dir), epoch);
    const { pendingTuningArrivals } = await import('#lib/output/review/engine/project-tuning-review.ts');
    const { homeProjectLocation } = await import('#lib/output/review/engine/project-media.ts');
    const { carryIssueText, controlChangeText } = await import('#lib/output/review/models/review-tuning-arrival.ts');
    const pending = epoch ? await pendingTuningArrivals(homeProjectLocation(project), readReviewFile(dir), epoch) : [];
    console.log(args.json ? JSON.stringify({ sourceEpoch: epoch, pending, rounds }, null, 2) : [
      ...pending.map(p => `New source · from #${p.from} · revision ${p.revision}\n  ${p.unavailable ?? [...p.changes.map(controlChangeText), ...(p.issues ?? []).map(carryIssueText)].join('\n  ')}`),
      formatReviewTuningHandoff(rounds),
    ].join('\n\n'));
  },
});
