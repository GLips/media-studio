// painting-source.ts: a `*.painting.ts` module and what evaluating it gives. painting() runs its factory at checked
// property values, checks the document, and keeps the evaluations last asked for, so a scene asking again each frame
// gets the same one; checkPaintingSource() is the same checks as a list, for a test or `studio paint check`. A render
// may override a painting's values over every scene's (`studio look --set`), installed before any scene loads.

import { tracedSync } from '#lib/platform/trace/models/trace-recorder.ts';
import { onPaintingCanvasDrawing, paintingSampledDocument } from './painting-canvas.ts';
import type { PaintingDocument } from './painting-document.ts';
import { checkPaintingDocument } from './painting-document-check.ts';
import { paintingFirstDifference } from './painting-document-difference.ts';
import { paintingProblemsWithOrigins } from './painting-layer-origin.ts';
import { paintingErrors, paintingProblem, paintingProblemsError, type PaintingProblem } from './painting-problem.ts';
import {
  paintingPropertyValues, paintingSchemaProblems, paintingValueProblems, paintingValuesKey, type PaintingPropertyRecord, type PropertySchema,
  type PropertyValues,
} from './painting-properties.ts';
import type { PaintingStyleCatalogue } from './painting-styles.ts';
import type { PaintingTree } from './painting-tree.ts';

/** What a painting source's file name ends in: `meadow.painting.ts`. */
export const PAINTING_SOURCE_SUFFIX = '.painting.ts';

/**
 * Pure: reads only `values` and imports. No clock, engine state or unseeded randomness; module-level constants and
 * pure memos are fine.
 */
export type PaintingFactory<S extends PropertySchema> = (values: PropertyValues<S>) => PaintingDocument;

/**
 * A `*.painting.ts` module: its factory as default, and `properties` (`as const satisfies PropertySchema`) when it
 * takes any. Other exports are the author's own.
 */
export type PaintingSourceModule<S extends PropertySchema = {}> = { readonly properties?: S; readonly default: PaintingFactory<S> };

/**
 * A source at one set of values: its document, checked, with its tree resolved and its warnings. Made by painting(),
 * once per source and values.
 */
export type PaintingEvaluation = {
  /** The source's name in problems: its factory's. */
  readonly source: string;
  readonly values: PaintingPropertyRecord;
  readonly document: PaintingDocument;
  readonly tree: PaintingTree;
  readonly warnings: readonly PaintingProblem[];
};

/** A source's name in problems and overrides: its factory's, or `painting source` for an anonymous one. */
export const paintingSourceName = <S extends PropertySchema>(source: PaintingSourceModule<S>) =>
  (source.default.name && source.default.name !== 'default' ? source.default.name : 'painting source');

/**
 * Property values a render paints sources at over a scene's own, by source name (paintingSourceName): JSON, as it
 * crosses into the render's page.
 */
export type PaintingValueOverrides = Readonly<Record<string, PaintingPropertyRecord>>;
let paintingValueOverrides: PaintingValueOverrides = {};

/** Sets the values painting() lays over a scene's from here on; a render's bundle sets them before any scene loads. */
export function setPaintingValueOverrides(overrides: PaintingValueOverrides): void {
  paintingValueOverrides = overrides;
}

/**
 * Evaluations another process prepares (a render's Node side, painting-render-drawings.ts), which painting() adopts
 * before it evaluates one itself: `adopt` gives the one prepared for source `name` at `values` (their key), if it's
 * here; `serves` says whether a miss of source `name` at the values keyed `key` is worth awaiting (paintingEvaluationsAwaited).
 */
export type PaintingEvaluationsPrepared = {
  readonly adopt: (name: string, values: PaintingPropertyRecord, key: string) => PaintingEvaluation | undefined;
  readonly serves: (name: string, key: string) => boolean;
};
let evaluationsPrepared: PaintingEvaluationsPrepared | null = null;

/** Sets where painting() finds evaluations prepared elsewhere; null for none. */
export function setPaintingEvaluationsPrepared(prepared: PaintingEvaluationsPrepared | null): void {
  evaluationsPrepared = prepared;
}

/** A source and values painting() was asked for, prepared nowhere yet, so the caller awaits them (paintingEvaluationsAwaited). */
export type PaintingEvaluationAsked = { readonly source: string; readonly values: PaintingPropertyRecord };

/** Thrown by painting() inside paintingEvaluationsAwaited for an evaluation to await: never seen outside it. */
class PaintingEvaluationAwaited extends Error {
  readonly asked: PaintingEvaluationAsked;
  constructor(asked: PaintingEvaluationAsked) {
    super(`painting: ${asked.source} is being prepared`);
    this.asked = asked;
  }
}
let awaitingEvaluations: 'now' | 'ahead' | undefined;
const localDrawingAhead = Symbol('local painting needed by a future frame');

/**
 * `work`'s result, or the first evaluation it asked painting() for that's to be prepared elsewhere, unmade here: the
 * caller awaits it and runs `work` again. `work` must be synchronous and repeatable, as reading a source is.
 */
export function paintingEvaluationsAwaited<T>(work: () => T): { result: T } | { asked: PaintingEvaluationAsked };
export function paintingEvaluationsAwaited(work: () => void, when: 'ahead'): { result: void } | { asked: PaintingEvaluationAsked };
export function paintingEvaluationsAwaited<T>(work: () => T, when: 'now' | 'ahead' = 'now'): { result: T | void } | { asked: PaintingEvaluationAsked } {
  const outer = awaitingEvaluations;
  awaitingEvaluations = when;
  try {
    return { result: work() };
  } catch (error) {
    if (error === localDrawingAhead) return { result: undefined };
    if (error instanceof PaintingEvaluationAwaited) return { asked: error.asked };
    throw error;
  } finally {
    awaitingEvaluations = outer;
  }
}

/** Each source's schema problems, found once. */
const schemaProblemsOf = new WeakMap<object, readonly PaintingProblem[]>();
/**
 * How many evaluations painting() keeps a source, the least recently asked for given up first. A source posed by a
 * value each frame (a subject in motion) makes a new one per drawing, about 2 MB each for the clapper; enough for a
 * shot's key drawings or a short cycle to be met again.
 */
export const PAINTING_EVALUATIONS_KEPT = 64;

/** The kind of the span evaluating a painting, its look's spans under it, as `studio trace` finds it. */
export const PAINTING_EVALUATION_TRACE_KIND = 'painting-evaluation';
/** Each source's evaluations, by its full values' key, in the order last asked for. */
type EvaluationCache = { entries: Map<string, { value: PaintingEvaluation; deposits: number }>; deposits: number };
const evaluationsOf = new WeakMap<object, EvaluationCache>();
// Keep about two detailed portrait drawings, or a longer cycle of lightweight ones.
const KEPT_DRAWING_DEPOSITS = 32_768;
/** How many evaluations painting() has made, adopted from elsewhere, and answered from its memo, since the module loaded. */
const evaluationCounts = { made: 0, adopted: 0, memoHits: 0 };

/**
 * painting()'s running counts: evaluations made, adopted (PaintingEvaluationsPrepared), and answered from the memo.
 * A cost report counts the change around a synchronous read of sources, which nothing else evaluates during.
 */
export const paintingEvaluationCounts = (): { readonly made: number; readonly adopted: number; readonly memoHits: number } => ({ ...evaluationCounts });

/** The schema's and the values' problems, and the full values when there are none. */
function sourceValues<S extends PropertySchema>(source: PaintingSourceModule<S>, given: Readonly<Partial<PaintingPropertyRecord>>) {
  const schema: PropertySchema = source.properties ?? {};
  const schemaProblems = schemaProblemsOf.get(source) ?? paintingSchemaProblems(schema);
  schemaProblemsOf.set(source, schemaProblems);
  if (schemaProblems.length > 0) return { problems: schemaProblems, values: null };
  const problems = paintingValueProblems(schema, given, paintingSourceName(source));
  return { problems, values: problems.length > 0 ? null : paintingPropertyValues(schema, given) };
}

/** The factory at `values`, which passed its schema: the one place a record of values becomes the factory's own type. */
function runFactory<S extends PropertySchema>(source: PaintingSourceModule<S>, values: PaintingPropertyRecord): PaintingDocument {
  // SAFETY: `values` holds every property of S, each checked against its spec (paintingValueProblems), defaults filled.
  return onPaintingCanvasDrawing(source, paintingValuesKey(values), () => paintingSampledDocument(source.default, () => source.default(values as PropertyValues<S>)));
}

/** What evaluating a source at values found: every problem, and the evaluation when none is an error. */
export type PaintingSourceEvaluation = { readonly problems: readonly PaintingProblem[]; readonly evaluation: PaintingEvaluation | null };

/**
 * `source` at checked `values`: its factory run (twice, its documents compared, when `purity` asks) and its document
 * checked, with `styles` when given. A throw inside the factory isn't caught.
 */
function evaluateAt<S extends PropertySchema>(
  source: PaintingSourceModule<S>, values: PaintingPropertyRecord, purity: boolean, styles?: PaintingStyleCatalogue,
): PaintingSourceEvaluation {
  const name = paintingSourceName(source), paintingDocument = runFactory(source, values);
  const differ = purity ? paintingFirstDifference(paintingDocument, runFactory(source, values)) : null;
  if (differ !== null) return { problems: [paintingProblem('error', 'document', differ, `${name} isn't pure: two calls differ at ${differ || 'the document itself'}`)], evaluation: null };
  const checked = checkPaintingDocument(paintingDocument, styles), tree = checked.tree;
  const problems = paintingProblemsWithOrigins(paintingDocument, checked.problems);
  if (!tree || paintingErrors(problems).length > 0) return { problems, evaluation: null };
  return { problems, evaluation: { source: name, values, document: paintingDocument, tree, warnings: problems } };
}

/**
 * `source` evaluated at `values` (defaults for the rest), any override set for it laid over them, checked, and kept
 * among the last PAINTING_EVALUATIONS_KEPT asked for. Throws one Error listing every problem when it has errors; a
 * throw inside the factory keeps its own stack.
 */
export function painting<S extends PropertySchema>(source: PaintingSourceModule<S>, values: Partial<PropertyValues<S>> = {}): PaintingEvaluation {
  const name = paintingSourceName(source), overrides = Object.hasOwn(paintingValueOverrides, name) ? paintingValueOverrides[name] : {};
  const given: Readonly<Partial<PaintingPropertyRecord>> = { ...values, ...overrides };
  const checked = sourceValues(source, given), { values: valuesChecked } = checked;
  if (!valuesChecked) throw paintingProblemsError(name, checked.problems);
  const key = paintingValuesKey(valuesChecked);
  const evaluations = evaluationsOf.get(source) ?? { entries: new Map<string, { value: PaintingEvaluation; deposits: number }>(), deposits: 0 };
  evaluationsOf.set(source, evaluations);
  const kept = evaluations.entries.get(key);
  if (kept) {
    evaluationCounts.memoHits++;
    evaluations.entries.delete(key);
    evaluations.entries.set(key, kept);
    return kept.value;
  }
  // A lookahead discovers work for the preparing process. Executing a local painter here discards its first canvas read.
  if (awaitingEvaluations === 'ahead') {
    if (evaluationsPrepared?.serves(name, key)) throw new PaintingEvaluationAwaited({ source: name, values: valuesChecked });
    throw localDrawingAhead;
  }
  const adopted = evaluationsPrepared?.adopt(name, valuesChecked, key);
  if (adopted) {
    evaluationCounts.adopted++;
    return keepEvaluation(evaluations, key, adopted);
  }
  if (awaitingEvaluations && evaluationsPrepared?.serves(name, key)) throw new PaintingEvaluationAwaited({ source: name, values: valuesChecked });
  evaluationCounts.made++;
  const { problems, evaluation } = tracedSync(`evaluating ${name}`, (span) => {
    const evaluated = evaluateAt(source, valuesChecked, false);
    const tree = evaluated.evaluation?.tree;
    if (span && tree) {
      span.add('layers', tree.layers.length, 'layers');
      span.add('deposits', tree.layers.reduce((sum, { node }) => sum + node.washes.reduce((n, wash) => n + wash.applications.length, 0), 0), 'deposits');
    }
    return evaluated;
  }, { kind: PAINTING_EVALUATION_TRACE_KIND });
  if (!evaluation) throw paintingProblemsError(name, problems);
  return keepEvaluation(evaluations, key, evaluation);
}

/** `evaluation` kept among `evaluations` under `key`, the least recently asked for given up past PAINTING_EVALUATIONS_KEPT. */
function keepEvaluation(evaluations: EvaluationCache, key: string, evaluation: PaintingEvaluation): PaintingEvaluation {
  const deposits = evaluation.tree.layers.reduce((sum, { node }) => sum + node.washes.reduce((n, w) => n + w.applications.length, 0), 0);
  const entries = evaluations.entries;
  entries.set(key, { value: evaluation, deposits });
  evaluations.deposits += deposits;
  for (const [oldest, entry] of entries) {
    if (entries.size === 1 || (entries.size <= PAINTING_EVALUATIONS_KEPT && evaluations.deposits <= KEPT_DRAWING_DEPOSITS)) break;
    entries.delete(oldest);
    evaluations.deposits -= entry.deposits;
  }
  return evaluation;
}

/**
 * Every problem `source` has at `values` that's found without solving, and its evaluation when none is an error: its
 * schema, the values, the factory's purity (called twice, its documents compared) and the document; with `styles`,
 * its brushes and paper assets too. A stage runs only if those before it found no error. Not kept, unlike painting().
 */
export function evaluatePaintingSource<S extends PropertySchema>(
  source: PaintingSourceModule<S>, values: Partial<PropertyValues<S>> = {}, styles?: PaintingStyleCatalogue,
): PaintingSourceEvaluation {
  const given: Readonly<Partial<PaintingPropertyRecord>> = values;
  const checked = sourceValues(source, given);
  return checked.values ? evaluateAt(source, checked.values, true, styles) : { problems: checked.problems, evaluation: null };
}

/** evaluatePaintingSource's problems, for a test. A throw inside the factory isn't caught. */
export function checkPaintingSource<S extends PropertySchema>(
  source: PaintingSourceModule<S>, values: Partial<PropertyValues<S>> = {}, styles?: PaintingStyleCatalogue,
): readonly PaintingProblem[] {
  return evaluatePaintingSource(source, values, styles).problems;
}
