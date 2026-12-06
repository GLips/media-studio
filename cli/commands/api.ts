// studio api: the reference for what a project imports, read from the code (lib/platform/scaffold/engine/studio-api-reference.ts).
import { defineCommand } from 'citty';

export default defineCommand({
  meta: {
    name: 'api',
    description: "List the project API or look up an export, including reel models.",
    about: "The index lists #studio and the storyboard, timeline and measurement modules. Looking up a name also searches reel models and prints the import, full signature and doc comment from the code.",
  },
  args: {
    name: { type: 'positional', required: false, description: 'An export, e.g. fitTake' },
  },
  async run({ args }) {
    const { findStudioApiExport, formatStudioApiExport, formatStudioApiIndex, readStudioApiExports } = await import('#lib/platform/scaffold/engine/studio-api-reference.ts');
    const exports = readStudioApiExports(args.name ? 'lookup' : 'index');
    console.log(args.name ? formatStudioApiExport(findStudioApiExport(exports, args.name)) : formatStudioApiIndex(exports));
  },
});
