import { defineCommand, type ArgsDef } from 'citty';
import { refuseUnknownCommandFlags } from '../../command-flags.ts';
import { studioProjectArg } from '../../project-arg.ts';

const tuneArgs = {
  project: studioProjectArg,
  json: { type: 'boolean', description: 'Print complete snapshots, kept takes, pair answers, notes and signatures as JSON' },
} as const satisfies ArgsDef;

export const reviewTuneCommand = defineCommand({
  meta: { name: 'tune', description: 'Read the settings landed on each reviewed subject, including unsigned edits.' },
  args: tuneArgs,
  async run({ args, rawArgs }) {
    refuseUnknownCommandFlags(rawArgs, tuneArgs);
    const { basename, join } = await import('node:path');
    const { resolveStudioProject, STUDIO_PROJECTS_DIR } = await import('#lib/platform/project/engine/studio-project.ts');
    const { readReviewFile } = await import('#lib/output/review/engine/review-file.ts');
    const { formatReviewTuningHandoff, reviewTuningHandoff } = await import('#lib/output/review/models/review-tuning-handoff.ts');
    const dir = resolveStudioProject(args.project), project = basename(dir), file = readReviewFile(dir);
    // A copied review can still be read by path without claiming its source is present in this checkout.
    const local = dir === join(STUDIO_PROJECTS_DIR, project) && file.decisions.some(d => d.tuning);
    const epoch = local ? (await import('#lib/output/render/engine/tuning-source-epoch.ts')).tuningSourceEpoch(project) : undefined;
    const rounds = reviewTuningHandoff(file, epoch);
    console.log(args.json ? JSON.stringify({ rounds }, null, 2) : formatReviewTuningHandoff(rounds));
  },
});
