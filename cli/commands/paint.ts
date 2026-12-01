// studio paint: painting sources (`*.painting.ts`, pure factories of a PaintingDocument): checked, compared, and
// solved on the GPU to be seen.
import { defineCommand, type ArgsDef } from 'citty';
import { paintingValueTextPairs } from '#lib/paint/document/models/painting-properties.ts';
import { checkedCommandOutFlag, refuseOptionsBeforeSubcommand, refuseUnknownCommandFlags } from '../command-flags.ts';

/** `--at`'s scene second, null when it's left out. */
function sceneSecondFlag(text: string | undefined): number | null {
  if (text === undefined) return null;
  const at = Number(text);
  if (text.trim() === '' || !Number.isFinite(at)) throw new Error(`--at takes a scene second, not "${text}"`);
  return at;
}

/** `--<flag>`'s `a=1,b=true` by name, as text: the source's schema reads each value. */
const flagValues = (flag: 'set' | 'to', list: string | undefined): Record<string, string> => Object.fromEntries(paintingValueTextPairs(flag, list ?? ''));

/**
 * Runs a paint verb, a throw printed whole and failing the run: a throw from a source's import or factory is the
 * author's bug, and its stack says where. The studio would print only its message. The render's tsx hooks come first:
 * a source timed by its project's timeline imports the track's audio.
 */
async function withPaintSourceStack(verb: () => Promise<void>): Promise<void> {
  try {
    await import('#lib/output/render/engine/tsx-test-hooks.ts');
    await verb();
  } catch (error) {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  }
}

/** `paint check` of the shots a project's scenes render (one scene's, given its file): each painting in time's key drawings, problem and warning printed by scene. */
async function checkSceneShots(arg: string): Promise<void> {
  const { paintingErrors, paintingProblemText } = await import('#lib/paint/document/models/painting-problem.ts');
  const { checkProjectSceneShots, shotSceneCheckTarget } = await import('#lib/paint/shot/engine/shot-scene-check.ts');
  const { project, scene } = shotSceneCheckTarget(arg);
  const checked = await checkProjectSceneShots(project, scene), problems = checked.flatMap(({ problems: found }) => found);
  for (const { scene: id, problems: found, plans } of checked) {
    for (const line of plans) console.log(`scene ${id}: ${line}`);
    for (const problem of found) console.log(`scene ${id}: ${paintingProblemText(problem)}`);
  }
  const errors = paintingErrors(problems).length, warnings = problems.length - errors, shots = checked.length;
  console.error(`paint check: ${shots} ${shots === 1 ? 'shot' : 'shots'}, ${errors} ${errors === 1 ? 'error' : 'errors'}, ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`);
  if (errors > 0) process.exitCode = 1;
}

const checkPaintArgs = {
  source: { type: 'positional', required: true, description: 'The *.painting.ts module; or a project (its name, folder or video.tsx), or a scene\'s file, whose painted shots to check' },
  set: { type: 'string', valueHint: 'hillTopPx=210,dusk=true', description: 'Property values, held to their schema like any other (an off-step value is an error)' },
  solve: { type: 'boolean', description: 'With no error, solve every sheet on the GPU: print each wash\'s start, damp window and set time, each application\'s landing time and each bloom\'s span damp again, sheet by sheet, and write the painting, and each film on its sheet\'s paper and edge, as PNGs' },
  out: { type: 'string', valueHint: 'meadow.solve', description: 'The folder --solve writes painting.png and films/<layer>.png into, in a folder that exists (default: <source>.solve in its project\'s out/check/, or beside it outside a project)' },
  at: { type: 'string', valueHint: '3.5', description: 'With --solve, solve only what lands by this scene second: the unclocked run and each clocked application landing by it (default: everything)' },
} as const satisfies ArgsDef;

const checkPaintCommand = defineCommand({
  meta: {
    name: 'check',
    description: "Check a painting source, or every painted shot in a project or scene, and print each problem.",
    about: "Given a *.painting.ts: evaluates it at its default property values (or those --set gives) and prints every problem found: the schema and values, the factory's purity (called twice, its documents compared), the document's shape and keys, its papers, brushes and assets against the workspace's styles, its geometry, charges and media, and washes, clocks and `on`s that can never hold. Each prints as `<path>: <message> [x0,y0 → x1,y1]`, the box in document px; warnings say so. With no error, it then prints the document's size and medium, each layer's medium, sheet, washes and applications, and how many `on` gates only a solve decides; with --solve, every sheet solved too (an application that can't land fails the check, naming where its rule failed).\n\nGiven a project (its name, folder or video.tsx) or a scene's file (scenes/<id>.tsx, bars/<id>.tsx): renders each of its scenes (or that one) in Node at its first, middle and last frames, with no picture, and compiles every painted shot as its render would, held to its scene's span. Prints each painting's key drawings (which moments it solves, at what values, and why) as `scene <id>: <plane>: …`, then each problem and motion warning (a speed jump at a key, a move or a hold's step too fast for nothing to blur, a visibility popping) as `scene <id>: <path>: <message>`.\n\nFails on any error.",
  },
  args: checkPaintArgs,
  run: ({ args, rawArgs }) => {
    // Read before the verb runs: a malformed flag is the command's to refuse in a line, not a source's stack.
    refuseUnknownCommandFlags(rawArgs, checkPaintArgs);
    if (!args.source.endsWith('.painting.ts')) {
      if (args.set !== undefined || args.solve || args.at !== undefined || args.out !== undefined) throw new Error('--set, --solve, --at and --out are a painting source\'s: a scene\'s shots are checked whole');
      return withPaintSourceStack(() => checkSceneShots(args.source));
    }
    const set = flagValues('set', args.set), at = sceneSecondFlag(args.at);
    if (at !== null && !args.solve) throw new Error('--at picks the prefix a solve paints: give --solve too');
    if (args.out !== undefined && !args.solve) throw new Error('--out is where a solve writes: give --solve too');
    const out = args.out === undefined ? null : checkedCommandOutFlag(args.out, { base: process.cwd(), writes: 'folder' });
    return withPaintSourceStack(async () => {
      const { paintingProblemText, paintingErrors } = await import('#lib/paint/document/models/painting-problem.ts');
      const { paintingCheckLeftToSolve, paintingEvaluationSummary } = await import('#lib/paint/document/models/painting-summary.ts');
      const { checkPaintingSourceFile } = await import('#lib/paint/document/engine/painting-source-load.ts');
      const { problems, evaluation } = await checkPaintingSourceFile(args.source, set);
      for (const problem of problems) console.log(paintingProblemText(problem));
      if (evaluation) for (const line of paintingEvaluationSummary(evaluation)) console.log(line);
      const errors = paintingErrors(problems).length, warnings = problems.length - errors;
      // A solve that follows decides what the check left; without one, the summary says what went unexamined.
      const leftToSolve = evaluation && !args.solve ? paintingCheckLeftToSolve(evaluation) : null;
      console.error(`paint check: ${errors} ${errors === 1 ? 'error' : 'errors'}, ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}${leftToSolve ? `; ${leftToSolve}` : ''}`);
      if (errors > 0) {
        process.exitCode = 1;
        return;
      }
      if (!args.solve) return;
      const { paintPaintingSourceStill, paintingSourceOutPath, writePaintingSolveImages } = await import('#lib/paint/document/engine/painting-still.ts');
      const { still, refused } = await paintPaintingSourceStill(args.source, set, { films: true, at, entryReports: true });
      if (!still) {
        console.error(`paint check: ${refused}`);
        process.exitCode = 1;
        return;
      }
      for (const problem of still.problems) console.log(paintingProblemText(problem));
      for (const line of [...still.lines, still.costs]) console.log(line);
      const wrote = writePaintingSolveImages(still, out ?? paintingSourceOutPath(args.source, '.solve'));
      console.error(`paint check: wrote ${wrote.painting} and ${still.films.length} films in ${wrote.films}`);
    });
  },
});

const stillPaintArgs = {
  source: { type: 'positional', required: true, description: 'The *.painting.ts module' },
  set: { type: 'string', valueHint: 'hillTopPx=210,dusk=true', description: 'Property values, held to their schema like any other' },
  out: { type: 'string', valueHint: 'meadow.png', description: 'The .png to write, in a folder that exists (default: <source>.png in its project\'s out/check/, or beside it outside a project)' },
  at: { type: 'string', valueHint: '3.5', description: 'Paint only what lands by this scene second: the unclocked run and each clocked application landing by it, finished (default: everything)' },
} as const satisfies ArgsDef;

const stillPaintCommand = defineCommand({
  meta: {
    name: 'still',
    description: "Paint a painting source to one PNG, at its default property values or those --set gives.",
    about: "Checked as `paint check` checks it, then its sheets solved on the GPU and laid as one PNG the document's size, each own sheet a cut-out of its paper. Prints its problems and the solve's warnings, and fails on any error, or on an application that can't land.",
  },
  args: stillPaintArgs,
  run: ({ args, rawArgs }) => {
    refuseUnknownCommandFlags(rawArgs, stillPaintArgs);
    const set = flagValues('set', args.set), at = sceneSecondFlag(args.at);
    const given = args.out === undefined ? null : checkedCommandOutFlag(args.out, { base: process.cwd(), writes: ['.png'] });
    return withPaintSourceStack(async () => {
      const { paintingProblemText, paintingErrors } = await import('#lib/paint/document/models/painting-problem.ts');
      const { paintPaintingSourceStill, paintingSourceOutPath, writePaintingStillPng } = await import('#lib/paint/document/engine/painting-still.ts');
      const { problems, still, refused } = await paintPaintingSourceStill(args.source, set, { films: false, at, entryReports: false });
      for (const problem of problems) console.log(paintingProblemText(problem));
      if (!still) {
        const errors = paintingErrors(problems).length;
        console.error(`paint still: ${refused ?? `${errors} ${errors === 1 ? 'error' : 'errors'}`}; nothing painted`);
        process.exitCode = 1;
        return;
      }
      for (const problem of still.problems) console.log(paintingProblemText(problem));
      for (const warning of still.warnings) console.log(`warning: ${warning}`);
      const out = given ?? paintingSourceOutPath(args.source, '.png');
      writePaintingStillPng(out, still.png);
      console.error(`paint still: wrote ${out}; ${still.costs}`);
    });
  },
});

const diffPaintArgs = {
  source: { type: 'positional', required: true, description: 'The *.painting.ts module' },
  edited: { type: 'positional', required: false, description: 'An edited copy to compare it with; the source again when left out' },
  set: { type: 'string', valueHint: 'hillTopPx=200,dusk=true', description: 'Property values both sides take' },
  to: { type: 'string', valueHint: 'hillTopPx=210', description: 'Property values the second side takes over --set' },
} as const satisfies ArgsDef;

const diffPaintCommand = defineCommand({
  meta: {
    name: 'diff',
    description: "Show what a solve would redo between two evaluations of a painting source.",
    about: "Compares a source at --set and at --set with --to on top, or a source and an edited copy (--set on both, --to on the second). Prints the document's fields that differ (paper colour among them, which re-solves nothing), then each wash in its sheet's order: `same`, `content` at the first path that differs in it, or `upstream` after the first change earlier on its sheet; on a wrapped document, a sheet whose margin moves past its power of two reads `upstream` from its start. A renamed layer, wash or application reads `content` at its key, which seeds its deposits; a renamed group never counts. A side with an error prints its problems instead; then it fails.",
  },
  args: diffPaintArgs,
  run: ({ args, rawArgs }) => {
    refuseUnknownCommandFlags(rawArgs, diffPaintArgs);
    const set = flagValues('set', args.set), to = flagValues('to', args.to);
    return withPaintSourceStack(async () => {
      const { diffPaintingSourceFiles } = await import('#lib/paint/document/engine/painting-source-load.ts');
      const { paintingProblemText, paintingErrors } = await import('#lib/paint/document/models/painting-problem.ts');
      const { paintingEvaluationDiffLines } = await import('#lib/paint/document/models/painting-evaluation-diff.ts');
      const { before, after, diff } = await diffPaintingSourceFiles({ file: args.source, texts: set }, { file: args.edited ?? args.source, texts: { ...set, ...to } });
      if (!diff) {
        for (const [side, { problems }] of [['before', before], ['after', after]] as const) {
          for (const problem of paintingErrors(problems)) console.error(`${side}: ${paintingProblemText(problem)}`);
        }
        process.exitCode = 1;
        return;
      }
      for (const line of paintingEvaluationDiffLines(diff)) console.log(line);
    });
  },
});

export default defineCommand({
  meta: {
    name: 'paint',
    description: "Check, paint and diff painting sources (*.painting.ts), solved on the GPU.",
    about: "A painting source is a pure TS factory returning a PaintingDocument.",
  },
  setup: refuseOptionsBeforeSubcommand,
  subCommands: { check: checkPaintCommand, diff: diffPaintCommand, still: stillPaintCommand },
});
