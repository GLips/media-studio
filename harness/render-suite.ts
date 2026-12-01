// render-suite.ts (`npm run bench:renders [-- <row names…>]`): the render benchmark suite
// (lib/output/render/engine/render-suite.ts), its rows one at a time holding the whole GPU, printed as a Markdown table.
// Named rows run alone: any row whose name holds one of the words given.
import { defineCommand } from 'citty';
import { RENDER_SUITE_ROWS, renderSuiteTable, runRenderSuite } from '#lib/output/render/engine/render-suite.ts';
import { runHarnessCommand } from './run-harness-command.ts';

const command = defineCommand({
  meta: { name: 'render-suite', description: 'Short cold renders, each timed from command to delivered file and split by where its seconds went.' },
  args: { rows: { type: 'positional', required: false, description: 'Words of the row names to run (all when none)' } },
  async run({ args }) {
    const words = args._.map(String);
    const rows = words.length ? RENDER_SUITE_ROWS.filter((row) => words.some((word) => row.name.includes(word))) : RENDER_SUITE_ROWS;
    if (!rows.length) throw new Error(`render-suite: no row is named by ${words.join(', ')}; the rows are ${RENDER_SUITE_ROWS.map((r) => r.name).join('; ')}`);
    const results = await runRenderSuite(rows, ({ row, ...result }) => process.stderr.write(`  ${row.name}: ${'failed' in result ? `failed: ${result.failed}` : `${result.wall.toFixed(1)} s`}\n`));
    process.stdout.write(`${renderSuiteTable(results).join('\n')}\n`);
  },
});

await runHarnessCommand(command, 'exclusive');
