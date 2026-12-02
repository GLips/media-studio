// trace-summary.ts: a trace read as text, for deciding what to make faster: time by span name with each span's self
// time (its own, outside its children), what each chunk's startup was spent on, and the same of two traces side by
// side. Chunks, startups and first draws are found by the names and kinds the render gives them
// (lib/output/render/engine/render-ledger.ts, render-chunks.ts), which this reads as plain strings. Pure.
import { TRACE_WINDOW_KIND, traceLabel, traceQuantity, type TraceSpan } from './trace-model.ts';

/** Time spent in spans of one name: how many, their seconds, their self seconds, the longest. */
export type TraceNameTime = { readonly name: string; readonly count: number; readonly seconds: number; readonly selfSeconds: number; readonly maxSeconds: number };

/** A span's name with its numbers as `#`, so a chunk's or a frame's spans group under one name. */
export const traceGroupName = (name: string) => name.replace(/\d+(\.\d+)?/g, '#');

/** Seconds covered by `intervals`, overlaps counted once. */
function coveredSeconds(intervals: readonly (readonly [number, number])[]): number {
  let covered = 0, reach = -Infinity;
  for (const [start, end] of intervals.toSorted((a, b) => a[0] - b[0])) {
    if (end <= reach) continue;
    covered += end - Math.max(start, reach);
    reach = end;
  }
  return covered;
}

/** Each span's children, by its id. */
function traceChildren(spans: readonly TraceSpan[]): ReadonlyMap<string, readonly TraceSpan[]> {
  const children = new Map<string, TraceSpan[]>();
  for (const span of spans) if (span.parent !== null) children.set(span.parent, [...(children.get(span.parent) ?? []), span]);
  return children;
}

/** `span`'s seconds outside its `children`, each clipped to it; none for a window. */
const selfSeconds = (span: TraceSpan, children: readonly TraceSpan[]) => (span.kind === TRACE_WINDOW_KIND ? 0 : span.end - span.start - coveredSeconds(children.map((c) => [Math.max(c.start, span.start), Math.min(c.end, span.end)] as const).filter(([s, e]) => e > s)));

/** Time by span name (traceGroupName), most self time first. */
export function traceTimeByName(spans: readonly TraceSpan[]): TraceNameTime[] {
  const children = traceChildren(spans), byName = new Map<string, TraceNameTime>();
  for (const span of spans) {
    const name = traceGroupName(span.name), seconds = span.end - span.start, was = byName.get(name) ?? { name, count: 0, seconds: 0, selfSeconds: 0, maxSeconds: 0 };
    byName.set(name, {
      name, count: was.count + 1, seconds: was.seconds + seconds, selfSeconds: was.selfSeconds + selfSeconds(span, children.get(span.id) ?? []), maxSeconds: Math.max(was.maxSeconds, seconds),
    });
  }
  return [...byName.values()].toSorted((a, b) => b.selfSeconds - a.selfSeconds);
}

/** One step of a chunk's startup: when it began after the chunk did, how long it took, how deep it lies under the chunk. */
export type TraceStartupPhase = { readonly name: string; readonly at: number; readonly seconds: number; readonly depth: number; readonly status: TraceSpan['status'] };

/** The solves a startup phase ran: how many, their seconds, and the longest few. */
export type TraceStartupSolves = { readonly under: string; readonly count: number; readonly seconds: number; readonly longest: readonly { readonly name: string; readonly seconds: number }[] };

/**
 * One chunk's startup, from the chunk's start to its first frame: each step in it, the solves its steps ran, and the
 * seconds no step covers.
 */
export type TraceChunkStartup = {
  readonly chunk: string; readonly seconds: number; readonly phases: readonly TraceStartupPhase[];
  readonly solves: readonly TraceStartupSolves[]; readonly unexplained: number;
};

const STARTUP_SOLVES_LISTED = 5;

/** What each chunk's startup was spent on, chunk by chunk in order. */
export function traceChunkStartups(spans: readonly TraceSpan[]): TraceChunkStartup[] {
  const children = traceChildren(spans);
  return spans.filter((s) => s.kind === 'chunk').toSorted((a, b) => a.start - b.start).flatMap((chunk) => {
    const startup = (children.get(chunk.id) ?? []).find((s) => s.name === 'startup');
    if (!startup) return [];
    const until = startup.end, phases: TraceStartupPhase[] = [], solves: TraceStartupSolves[] = [];
    const walk = (span: TraceSpan, depth: number) => {
      const under = (children.get(span.id) ?? []).filter((s) => s.start < until).toSorted((a, b) => a.start - b.start);
      const solved = under.filter((s) => s.kind === 'solve');
      if (solved.length) {
        solves.push({
          under: span.name, count: solved.length, seconds: coveredSeconds(solved.map((s) => [s.start, s.end])),
          longest: solved.toSorted((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, STARTUP_SOLVES_LISTED).map((s) => ({ name: s.name, seconds: s.end - s.start })),
        });
      }
      // The startup span is the window itself, not a step in it.
      for (const child of under.filter((s) => s.kind !== 'solve' && s !== startup)) {
        phases.push({ name: child.name, at: child.start - chunk.start, seconds: child.end - child.start, depth, status: child.status });
        walk(child, depth + 1);
      }
    };
    walk(chunk, 0);
    const direct = (children.get(chunk.id) ?? []).filter((s) => s !== startup && s.start < until);
    const covered = coveredSeconds(direct.map((s) => [Math.max(s.start, chunk.start), Math.min(s.end, until)] as const).filter(([s, e]) => e > s));
    return [{ chunk: chunk.name, seconds: until - chunk.start, phases, solves, unexplained: until - chunk.start - covered }];
  });
}

/** One name's time in two traces, `before` and `after`, in seconds (0 where it ran in only one). */
export type TraceNameTimeChange = { readonly name: string; readonly before: TraceNameTime | null; readonly after: TraceNameTime | null; readonly selfChange: number };

/** Each name's time in `before` against `after`, the biggest change in self time first. */
export function traceTimeByNameChange(before: readonly TraceNameTime[], after: readonly TraceNameTime[]): TraceNameTimeChange[] {
  const names = new Set([...before, ...after].map((t) => t.name));
  return [...names].map((name) => {
    const was = before.find((t) => t.name === name) ?? null, now = after.find((t) => t.name === name) ?? null;
    return { name, before: was, after: now, selfChange: (now?.selfSeconds ?? 0) - (was?.selfSeconds ?? 0) };
  }).toSorted((a, b) => Math.abs(b.selfChange) - Math.abs(a.selfChange));
}

/** The ms quantities the reader tables by span name: GPU time, encoding and submitting, readback waits, hashing. */
export const TRACE_MS_QUANTITIES = ['gpu', 'encode', 'submit', 'readback wait', 'digest'] as const;

/** One span name's ms quantities summed, TRACE_MS_QUANTITIES' order, and its spans that went untimed on the GPU. */
export type TraceNameQuantities = { readonly name: string; readonly count: number; readonly ms: readonly number[]; readonly untimed: number };

/** Each span name (traceGroupName) carrying any of TRACE_MS_QUANTITIES, with their sums, most GPU time first. */
export function traceQuantitiesByName(spans: readonly TraceSpan[]): TraceNameQuantities[] {
  const byName = new Map<string, { count: number; ms: number[]; untimed: number }>();
  for (const span of spans) {
    const ms = TRACE_MS_QUANTITIES.map((q) => traceQuantity(span, q) ?? 0), untimed = traceLabel(span, 'gpu') === 'untimed' ? 1 : 0;
    if (!untimed && ms.every((v) => v === 0)) continue;
    const name = traceGroupName(span.name), was = byName.get(name) ?? { count: 0, ms: TRACE_MS_QUANTITIES.map(() => 0), untimed: 0 };
    byName.set(name, { count: was.count + 1, ms: was.ms.map((v, i) => v + ms[i]), untimed: was.untimed + untimed });
  }
  return [...byName].map(([name, { count, ms, untimed }]) => ({ name, count, ms, untimed })).toSorted((a, b) => b.ms[0] - a.ms[0] || b.ms.reduce((x, y) => x + y) - a.ms.reduce((x, y) => x + y));
}

/** Every span under `root`, at any depth. */
function traceDescendants(children: ReadonlyMap<string, readonly TraceSpan[]>, root: TraceSpan): TraceSpan[] {
  const found: TraceSpan[] = [];
  for (let open = [...(children.get(root.id) ?? [])], next = open.pop(); next; next = open.pop()) {
    found.push(next);
    open.push(...(children.get(next.id) ?? []));
  }
  return found;
}

/** Each quantity `spans` carry, summed by name, its unit kept. */
function traceQuantitiesSummed(spans: readonly TraceSpan[]): ReadonlyMap<string, { readonly value: number; readonly unit: string }> {
  const sums = new Map<string, { value: number; unit: string }>();
  for (const span of spans) {
    for (const [name, value] of Object.entries(span.attributes ?? {})) {
      if (typeof value !== 'object') continue;
      const was = sums.get(name);
      sums.set(name, { value: (was?.value ?? 0) + value.value, unit: value.unit });
    }
  }
  return sums;
}

/** A row of a painting's evaluation: spans of one name under one parent, how deep, how many, their seconds and quantities. */
export type TraceEvaluationRow = {
  readonly name: string; readonly depth: number; readonly count: number; readonly seconds: number;
  readonly quantities: ReadonlyMap<string, { readonly value: number; readonly unit: string }>;
};

/** The span kinds a painting's evaluation is traced in: the evaluation, and its look's draws, rounds and canvas estimates. */
const EVALUATION_KIND = 'painting-evaluation', LOOK_KIND = 'look';

/**
 * Each painting evaluated, and the look spans under it as a tree, siblings of one name (traceGroupName) folded into a
 * row: where an evaluation's time goes, pass by pass and round by round.
 */
export function traceEvaluations(spans: readonly TraceSpan[]): TraceEvaluationRow[] {
  const children = traceChildren(spans), rows: TraceEvaluationRow[] = [];
  const fold = (group: readonly TraceSpan[], depth: number) => {
    const byName = new Map<string, TraceSpan[]>();
    for (const span of group.toSorted((a, b) => a.start - b.start)) byName.set(traceGroupName(span.name), [...(byName.get(traceGroupName(span.name)) ?? []), span]);
    for (const [name, alike] of byName) {
      rows.push({ name, depth, count: alike.length, seconds: alike.reduce((sum, s) => sum + s.end - s.start, 0), quantities: traceQuantitiesSummed(alike) });
      fold(alike.flatMap((s) => (children.get(s.id) ?? []).filter((c) => c.kind === LOOK_KIND)), depth + 1);
    }
  };
  fold(spans.filter((s) => s.kind === EVALUATION_KIND), 0);
  return rows;
}

/**
 * A solve as the GPU saw it: its seconds and counts, its steps' summed ms (GPU from timestamp queries, encoding,
 * submitting, waits), how many steps were timed on the GPU and how many went untimed.
 */
export type TraceSolveRow = {
  readonly name: string; readonly seconds: number;
  readonly counts: ReadonlyMap<string, { readonly value: number; readonly unit: string }>;
  readonly ms: ReadonlyMap<string, number>; readonly busyByPass: ReadonlyMap<string, number>; readonly timedSteps: number; readonly untimedSteps: number;
};

/** The ms quantities a solve's spans carry that its row sums: GPU busy, encoding, submitting and the waits. */
export const TRACE_SOLVE_MS = ['gpu busy', 'encode', 'submit', 'readback wait', 'check wait'] as const;

/** What a step's GPU busy ms of the passes of one label is named, before the label: what a solve's row splits by. */
export const TRACE_GPU_BUSY_BY_PASS = 'gpu busy: ';

/** Each solve (spans of kind `solve`), in order: what it counted, and its steps' GPU, CPU and wait ms. */
export function traceSolves(spans: readonly TraceSpan[]): TraceSolveRow[] {
  const children = traceChildren(spans);
  return spans.filter((s) => s.kind === 'solve').toSorted((a, b) => a.start - b.start).map((solve) => {
    const under = traceDescendants(children, solve), summed = traceQuantitiesSummed(under);
    return {
      name: solve.name, seconds: solve.end - solve.start, counts: traceQuantitiesSummed([solve]),
      ms: new Map(TRACE_SOLVE_MS.map((q) => [q, summed.get(q)?.value ?? 0])),
      busyByPass: new Map([...summed].flatMap(([q, { value }]) => (q.startsWith(TRACE_GPU_BUSY_BY_PASS) ? [[q.slice(TRACE_GPU_BUSY_BY_PASS.length), value] as const] : [])).toSorted((a, b) => b[1] - a[1])),
      timedSteps: under.filter((s) => traceQuantity(s, 'gpu') !== undefined).length, untimedSteps: under.filter((s) => traceLabel(s, 'gpu') === 'untimed').length,
    };
  });
}

/**
 * Seconds in the spans `step` names, over a whole trace: one inside another it names counts as the outer's, and with
 * `within`, only those inside a span it names count. Spans on parallel tabs add up, as work rather than wall time.
 */
export function traceStepSeconds(spans: readonly TraceSpan[], step: (name: string) => boolean, within?: (name: string) => boolean): number {
  const byId = new Map(spans.map((span) => [span.id, span]));
  const ancestors = (span: TraceSpan): TraceSpan[] => {
    const parent = span.parent === null ? undefined : byId.get(span.parent);
    return parent ? [parent, ...ancestors(parent)] : [];
  };
  return spans.filter((span) => {
    if (!step(span.name)) return false;
    const above = ancestors(span);
    return !above.some((a) => step(a.name)) && (!within || above.some((a) => within(a.name)));
  }).reduce((sum, span) => sum + span.end - span.start, 0);
}
