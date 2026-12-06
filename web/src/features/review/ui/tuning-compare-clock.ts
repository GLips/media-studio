import type { ResolvedTuning, TuningKnob, TuningValues } from '#lib/platform/tuning/models/tuning.ts';

import type { TuningPane } from './tuning-compare-pane.tsx';

type Clock = Pick<ResolvedTuning<unknown>, 'magnets' | 'frames' | 'fps'>;

/** Candidate time in seconds at frame zero of the shared comparison clock. */
export function tuningComparedOffset(master: Clock, follower: Clock, join: number) {
  if (master === follower) return 0;
  const anchor = master.magnets.filter(tick => tick.kind === 'cue' && tick.frame < join)
    .toSorted((a, b) => b.frame - a.frame)
    .map(tick => ({ master: tick.frame, other: follower.magnets.find(other => other.kind === 'cue' && other.label === tick.label)?.frame }))
    .find(cue => cue.other !== undefined);
  return (anchor?.other ?? 0) / follower.fps - (anchor?.master ?? 0) / master.fps;
}

/** Align at a common cue, then park the shorter take at its end. */
export function tuningComparedFrame(frame: number, master: Clock, follower: Clock, join: number): number {
  const seconds = frame / master.fps + tuningComparedOffset(master, follower, join);
  return Math.max(0, Math.min(follower.frames - 1, Math.round(seconds * follower.fps)));
}

type Span = { from: number; end: number };

/** Pick the bound appearance containing the playhead or, when auditioning a control, the nearest one. */
function appearance<P>(candidate: ResolvedTuning<P>, control: string | undefined, frame: number, nearest: boolean) {
  const bindings = [...candidate.propertyTracks ?? [], ...candidate.actionStrips ?? [], ...candidate.eventTracks ?? []];
  const object = candidate.objects?.find(o => o.properties.some(p => p.id === control));
  const ids = new Set(object?.properties.map(p => p.id));
  const direct = bindings.filter(p => p.id === control);
  const related = bindings.filter(p => ids.has(p.id) || ('drivers' in p && p.drivers.includes(control ?? '')));
  let spans: readonly Span[] = bindings;
  if (direct.length) spans = direct;
  else if (related.length) spans = related;
  else if (control) spans = candidate.lanes.find(lane => lane.id === control)?.intervals ?? [];
  const distance = (span: Span) => Math.max(span.from - frame, 0, frame - (span.end - 1));
  const found = spans.toSorted((a,b) => distance(a) - distance(b) || (a.end-a.from) - (b.end-b.from))[0];
  return found && (nearest || distance(found) === 0) ? { from: found.from, end: found.end - 1 } : undefined;
}

/** Last playable frame of the selected source appearance on its own candidate clock. */
export function passageLastFrame<P>(candidate: ResolvedTuning<P>, local: number, selected?: string) {
  return appearance(candidate, selected, local, false)?.end;
}

export function controlComparisonAudition<P>(control: TuningKnob, values: TuningValues, master: ResolvedTuning<P>,
  resolve: (values: TuningValues) => ResolvedTuning<P>, join: number, playhead = join) {
  const range = appearance(master, control.id, playhead, true);
  if (!range) return undefined;
  for (const option of control.comparison ?? []) {
    const candidate = resolve({ ...values, [control.id]: option.value });
    const offset = tuningComparedOffset(master, candidate, join);
    const bounds = appearance(candidate, control.id, (playhead / master.fps + offset) * candidate.fps, true);
    if (!bounds) continue;
    range.from = Math.min(range.from, Math.round((bounds.from / candidate.fps - offset) * master.fps));
    range.end = Math.max(range.end, Math.round((bounds.end / candidate.fps - offset) * master.fps));
  }
  return { from: Math.max(0, range.from), end: Math.min(master.frames - 1, range.end) };
}

export function stageTake<P>(slot: TuningPane, resolve: (values: TuningValues) => ResolvedTuning<P>, master: ResolvedTuning<P>, join: number) {
  const candidate = resolve(slot.take.values);
  return { side: slot.side, audible: slot.audible, values: slot.take.values, resolved: candidate, offset: tuningComparedOffset(master, candidate, join) };
}
