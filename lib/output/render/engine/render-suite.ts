// render-suite.ts: the render benchmark suite (`npm run bench:renders`): short renders chosen to cover what makes a
// painted render slow, each run as `studio render` in a process of its own from command to delivered file, cold (an
// empty solved-paint cache, and for one row an empty bundle cache), and tabled by where its seconds went from its
// trace. Rows name workspace projects, so a checkout without them can't run those rows. Node only.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STUDIO_ROOT } from '#lib/platform/project/engine/studio-project.ts';
import { withStudioTemp } from '#lib/platform/temp/engine/studio-temp.ts';
import { traceOfChromeTrace, type ChromeTrace } from '#lib/platform/trace/models/chrome-trace.ts';
import type { TraceSpan } from '#lib/platform/trace/models/trace-model.ts';
import { traceStepSeconds, traceTimeByName } from '#lib/platform/trace/models/trace-summary.ts';
import type { RenderHistoryRecord } from './render-history.ts';
import { renderGpuWaitSeconds } from './render-ledger.ts';

/**
 * A row: a render of `frames` (`a:b`, inclusive) of `project`. `bundle: 'cold'` bundles from nothing kept;
 * `paint: 'warm'` renders twice into one empty solved-paint cache and times the second.
 */
export type RenderSuiteRow = { readonly name: string; readonly project: string; readonly frames: string; readonly bundle?: 'cold'; readonly paint?: 'warm' };

/**
 * The rows: an unseen oil drawing at frame 0 (the acceptance test, under 10 s), another unseen one, two in one render,
 * two actors in one frame, frame 0 bundled cold and solved warm, a landscape, and a wet shot seeked to its middle.
 */
export const RENDER_SUITE_ROWS: readonly RenderSuiteRow[] = [
  { name: 'oil frame 0', project: '2026-12-oil-card-compare', frames: '0:0' },
  { name: 'oil frame 15', project: '2026-12-oil-card-compare', frames: '15:15' },
  { name: 'oil frames 0-3, two drawings', project: '2026-12-oil-card-compare', frames: '0:3' },
  { name: 'oil frames 0-23, a second of eleven drawings', project: '2026-12-oil-card-compare', frames: '0:23' },
  { name: 'oil frame 0, bundled cold', project: '2026-12-oil-card-compare', frames: '0:0', bundle: 'cold' },
  { name: 'oil frame 0, paint warm', project: '2026-12-oil-card-compare', frames: '0:0', paint: 'warm' },
  { name: 'two actors, frame 0', project: '2026-11-looks-proof', frames: '0:0' },
  { name: 'landscape frame 0', project: '2026-09-fresh-landscape', frames: '0:0' },
  { name: 'gouache title, seeked to 60', project: '2026-10-gouache-title-live-ui', frames: '60:60' },
  { name: 'wet heron, seeked to 150', project: '2026-10-heron-at-dusk', frames: '150:150' },
];

const named = (...names: string[]) => (name: string) => names.includes(name);
const startsWith = (prefix: string) => (name: string) => name.startsWith(prefix);
const inChunk = (name: string) => name.endsWith(' frames');

/**
 * The columns after wall time, each seconds of work from the trace, tabs added up. `page start` is a frame page's until
 * it loads its shot; `evaluating` is the looks' CPU work; `compile` the sheet programs' own; `sheets` the GPU solves.
 */
const RENDER_SUITE_COLUMNS: readonly { readonly label: string; readonly of: (spans: readonly TraceSpan[]) => number }[] = [
  { label: 'bundle', of: (spans) => traceStepSeconds(spans, named('bundle')) },
  { label: 'timeline', of: (spans) => traceStepSeconds(spans, named('timeline')) },
  { label: 'page start', of: (spans) => traceStepSeconds(spans, named('browser launch', 'GPU probe', 'composition select', 'navigation', 'page scripts'), inChunk) },
  { label: 'evaluating', of: (spans) => traceStepSeconds(spans, startsWith('evaluating ')) },
  { label: 'compile', of: (spans) => traceTimeByName(spans).find((t) => t.name === 'compile')?.selfSeconds ?? 0 },
  { label: 'sheets', of: (spans) => traceStepSeconds(spans, startsWith('sheet ')) },
  { label: 'first draws', of: (spans) => traceStepSeconds(spans, named('first draw')) },
  { label: 'GPU wait', of: renderGpuWaitSeconds },
];

/** A row's result: its wall seconds and its columns', or why it failed. */
export type RenderSuiteResult = { readonly row: RenderSuiteRow; readonly wall: number; readonly columns: readonly number[] } | { readonly row: RenderSuiteRow; readonly failed: string };

/** Runs `studio render` with `env` added, logging to `log`; its wall seconds. Throws with the log's tail on failure. */
async function timedRender(row: RenderSuiteRow, dir: string, env: Readonly<Record<string, string>>): Promise<number> {
  const log = join(dir, 'render.log'), out = openSync(log, 'a'), started = performance.now();
  const args = [join(STUDIO_ROOT, 'cli', 'studio.ts'), 'render', row.project, '--frames', row.frames, '--out', join(dir, 'out.mp4')];
  const code = await new Promise<number | null>((resolve, reject) => {
    spawn(process.execPath, args, { cwd: STUDIO_ROOT, env: { ...process.env, ...env }, stdio: ['ignore', out, out] }).on('error', reject).on('exit', resolve);
  });
  closeSync(out);
  if (code !== 0) throw new Error(readFileSync(log, 'utf8').trim().split('\n').slice(-3).join(' / '));
  return (performance.now() - started) / 1000;
}

/** Runs `row` in a temporary folder of its own: its history, traces, paint cache and output there. */
function runRenderSuiteRow(row: RenderSuiteRow): Promise<RenderSuiteResult> {
  return withStudioTemp('render-suite', async (dir) => {
    const history = join(dir, 'render-history.jsonl'), bundles = join(dir, 'bundles');
    mkdirSync(bundles);
    const env = { STUDIO_RENDER_HISTORY: history, STUDIO_PAINT_CACHE: join(dir, 'paint-cache'), ...(row.bundle === 'cold' && { STUDIO_KEPT_BUNDLES: bundles }) };
    try {
      if (row.paint === 'warm') await timedRender(row, dir, env);
      const wall = await timedRender(row, dir, env);
      // SAFETY: each history line is a RenderHistoryRecord; the last is this render's.
      const record = JSON.parse(readFileSync(history, 'utf8').trim().split('\n').at(-1)!) as RenderHistoryRecord;
      // SAFETY: a render trace is written by encodeChromeTrace (lib/platform/trace/engine/trace-files.ts).
      const { spans } = traceOfChromeTrace(JSON.parse(readFileSync(record.trace!, 'utf8')) as ChromeTrace);
      return { row, wall, columns: RENDER_SUITE_COLUMNS.map(({ of }) => of(spans)) };
    } catch (error) {
      return { row, failed: error instanceof Error ? error.message : String(error) };
    }
  });
}

/** Runs `rows` one after another, each result given to `each` as it lands. */
export async function runRenderSuite(rows: readonly RenderSuiteRow[], each: (result: RenderSuiteResult) => void): Promise<RenderSuiteResult[]> {
  // One at a time: rows running together would time each other's contention.
  return rows.reduce<Promise<RenderSuiteResult[]>>(async (before, row) => {
    const results = await before, result = await runRenderSuiteRow(row);
    each(result);
    return [...results, result];
  }, Promise.resolve([]));
}

/** `results` as a Markdown table, seconds to one place: for the terminal and for pasting onto a ticket. */
export function renderSuiteTable(results: readonly RenderSuiteResult[]): string[] {
  const head = ['row', 'wall', ...RENDER_SUITE_COLUMNS.map((c) => c.label)];
  return [
    `| ${head.join(' | ')} |`, `|${head.map((_, i) => (i ? '---:' : '---')).join('|')}|`,
    ...results.map((result) => ('failed' in result
      ? `| ${result.row.name} | failed: ${result.failed} |`
      : `| ${[result.row.name, ...[result.wall, ...result.columns].map((seconds) => seconds.toFixed(1))].join(' | ')} |`)),
  ];
}

