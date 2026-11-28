// render-span-table.ts: where a render command's time went, as the table it prints at its end: each of its spans in
// the ledger, the workers and GPU it had, and its chunked passes summed. Node only.
import { renderGpuWaitSeconds, RENDER_SPAN_KINDS, RENDER_TRACE_PRODUCER, type RenderLedger } from './render-ledger.ts';
import { traceClock } from '#lib/platform/trace/engine/trace-collector.ts';
import { traceLabel, traceQuantity, type TraceSpan } from '#lib/platform/trace/models/trace-model.ts';

/** Seconds `spans` took between them. */
const spanSeconds = (spans: readonly TraceSpan[]) => spans.reduce((sum, s) => sum + s.end - s.start, 0);

/** A chunked pass's chunks in one line: how they started, drew and packed, which their spans hold one by one. */
function formatChunkSpans(pass: TraceSpan, spans: readonly TraceSpan[]): string {
  const chunks = spans.filter((s) => s.parent === pass.id && s.kind === RENDER_SPAN_KINDS.chunk);
  const underChunks = (name: string) => spans.filter((s) => s.name === name && chunks.some((c) => c.id === s.parent));
  const startups = underChunks('startup').map((s) => (s.end - s.start).toFixed(1)), drawing = underChunks('drawing');
  const frames = drawing.reduce((sum, s) => sum + (traceQuantity(s, 'frames') ?? 0), 0);
  const ofPass = (test: (s: TraceSpan) => boolean) => spans.filter((s) => s.parent === pass.id && test(s));
  const failed = chunks.filter((c) => c.status !== 'ok').length;
  return [
    `${chunks.length} chunk${chunks.length > 1 ? 's' : ''}${failed ? ` (${failed} failed)` : ''}`,
    `startup ${startups.join(', ')}s`,
    ...(frames ? [`steady ${Math.round((spanSeconds(drawing) * 1000) / frames)} ms/frame`] : []),
    `packing ${spanSeconds(ofPass((s) => s.kind === RENDER_SPAN_KINDS.packing)).toFixed(1)}s (waited on ${spanSeconds(ofPass((s) => s.name === 'waiting on packing')).toFixed(1)}s)`,
  ].join(' · ');
}

/**
 * The ledger's spans as a table, with the workers and GPU backends its renders had: where a command's time went. Each
 * top-level span is a row, its children under it, a chunked pass's chunks summed in a line. Spans overlap, so rows don't
 * add up: the wall-clock (the whole process) and the GPU lease wait close it.
 */
export function formatRenderSpans({ trace }: Pick<RenderLedger, 'trace'>): string[] {
  // The command's own spans: its pages' are in the trace, read with `studio trace`.
  const spans = trace.trace().spans.filter((s) => s.producer === RENDER_TRACE_PRODUCER);
  const ordered = spans.toSorted((a, b) => a.start - b.start), childrenOf = (id: string | null) => ordered.filter((s) => s.parent === id);
  const width = Math.max(...ordered.map((s) => s.name.length + 2), 'GPU lease wait'.length);
  const gpu = [...new Set(spans.flatMap((s) => traceLabel(s, 'gpu') ?? []))];
  const row = (span: Pick<TraceSpan, 'name' | 'status'>, seconds: number, at?: number, workers?: number) =>
    `  ${(span.status === 'ok' ? span.name : `${span.name} (${span.status})`).padEnd(width)}  ${seconds.toFixed(1).padStart(6)}s${at === undefined ? '' : `  at ${at.toFixed(1)}s`}${workers ? `  ${workers} worker${workers > 1 ? 's' : ''}` : ''}`;
  const chunked = new Set<string>([RENDER_SPAN_KINDS.chunk, RENDER_SPAN_KINDS.packing]);
  const rowsOf = (span: TraceSpan): string[] => {
    const children = childrenOf(span.id);
    return [
      row(span, span.end - span.start, span.start, traceQuantity(span, 'workers')),
      ...children.filter((c) => !chunked.has(c.kind ?? '') && c.name !== 'waiting on packing').map((c) => `  ${row(c, c.end - c.start, c.start)}`),
      ...(children.some((c) => c.kind === RENDER_SPAN_KINDS.chunk) ? [`      ${formatChunkSpans(span, spans)}`] : []),
    ];
  };
  return [
    `timing, GPU ${gpu.join('; ') || 'unused'}:`,
    ...childrenOf(null).flatMap(rowsOf),
    row({ name: 'GPU lease wait', status: 'ok' }, renderGpuWaitSeconds(spans)),
    row({ name: 'wall-clock', status: 'ok' }, traceClock()),
  ];
}
