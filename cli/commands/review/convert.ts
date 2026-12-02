// studio review convert: rewrites a project's one-file review (review/review.json) as a file per note, decision and
// sign-off, for a branch cut before reviews were kept that way, or a checkout with uncommitted edits to one.
import { defineCommand, type ArgsDef } from 'citty';
import { refuseUnknownCommandFlags } from '../../command-flags.ts';

const reviewConvertArgs = {
  projects: { type: 'positional', required: false, description: 'The projects to convert, by folder name; every project in this work/ checkout holding review/review.json by default' },
} as const satisfies ArgsDef;

export const reviewConvertCommand = defineCommand({
  meta: {
    name: 'convert',
    description: "Rewrite a one-file review (review/review.json) as a file per note, decision and sign-off.",
    about: "For a branch or checkout still holding the one-file review, which every other review command refuses: run it after merging main, or wherever review/review.json comes back. Note ids keep their numbers (#12 stays #12). Safe to run again: a converted project is passed over, and a convert cut short finishes. A project holding review.json and per-note files both is refused, naming it: keep the one that's current, then run it again. Commit the result.",
  },
  args: reviewConvertArgs,
  async run({ args, rawArgs }) {
    refuseUnknownCommandFlags(rawArgs, reviewConvertArgs);
    const { existsSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { resolveStudioProject, STUDIO_PROJECTS_DIR } = await import('#lib/platform/project/engine/studio-project.ts');
    const { convertOneFileReview, ReviewFormatOutdated } = await import('#lib/output/review/engine/review-file.ts');
    const named = args._.flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean);
    const dirs = named.length
      ? named.map((p) => resolveStudioProject(p))
      : readdirSync(STUDIO_PROJECTS_DIR).map((p) => join(STUDIO_PROJECTS_DIR, p)).filter((dir) => existsSync(join(dir, 'review', 'review.json')));
    const refused: string[] = [];
    for (const dir of dirs) {
      try {
        console.log(`${convertOneFileReview(dir) === 'converted' ? 'converted' : 'nothing to convert in'} ${dir}`);
      } catch (error) {
        if (!(error instanceof ReviewFormatOutdated)) throw error;
        refused.push(error.message);
      }
    }
    if (refused.length) throw new Error(refused.join('\n'));
    if (!dirs.length) console.log('no project here holds review/review.json');
  },
});
