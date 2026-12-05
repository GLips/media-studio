import type { ReactNode } from 'react';
import type { ResolvedTuning, TuningKnob, TuningResolvedLane, TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';

export type TuningClock = Omit<ResolvedTuning<never>, 'piece'>;
export type TuningAudition = { from: number; end: number; park: number; loop: boolean };
export type TuningContextLane = {label:string; bands:ReactNode};
export type TuningLanesProps = {
  disabled?: boolean;
  motionEnabled?: boolean;
  indexOpen?: boolean;
  stride?: ReactNode;
  previousEdge?: number;
  presets?: readonly TuningTake[];

  contextLanes?: readonly TuningContextLane[];
  knobs: readonly TuningKnob[];
  resolved: TuningClock;
  baseline: TuningClock;
  resolve: (values: TuningValues) => TuningClock;
  values: TuningValues;
  frame: number;
  selected: string | null;
  onSelect: (id: string) => void;
  onBegin: (id: string) => void;
  onPreview: (values: TuningValues, frame: number) => void;
  onLand: (values: TuningValues, id: string, audition?: TuningAudition) => void;
  onCancel: () => void;
  onReplay: (audition: TuningAudition) => void;
  onSeek: (frame: number) => void;
};

export function tuningJoin(clock: TuningClock, lane: TuningResolvedLane, frame: number, loop: boolean): TuningAudition {
  const margin = Math.round(clock.fps / 2);
  const span = lane.intervals.find(i => i.from <= frame && frame < i.end) ?? lane.intervals[0];
  const park = lane.grip?.frame ?? span?.from ?? frame;
  const narrow = span && !lane.grip && span.end - span.from <= clock.fps * 2;
  return {
    from: Math.max(0, (narrow ? span.from : park) - margin),
    end: Math.min(clock.frames - 1, (narrow ? span.end - 1 : park) + margin), park, loop,
  };
}

export function tuningBeatLength(clock: TuningClock, frame: number): number | undefined {
  const beats = clock.magnets.filter(m => m.kind === 'beat').map(m => m.frame).toSorted((a, b) => a - b);
  if (beats.length < 2) return undefined;
  const index = Math.max(1, beats.findIndex(beat => beat > frame));
  if (frame >= beats[beats.length - 1]) return beats[beats.length - 1] - beats[beats.length - 2];
  return beats[index] - beats[index - 1];
}

type Magnet = TuningClock['magnets'][number];
const priority = { cue: 0, word: 1, beat: 2 };

/** Probe the binding once at grab. Only ticks that stayed put can attract the dragged cue. */
export function tuningReferenceTicks(clock: TuningClock, resolve: TuningLanesProps['resolve'], id: string, edge: number): Magnet[] {
  let displaced = resolve(clock.moveEdge(id, clock.frames));
  if (displaced.lanes.find(l => l.id === id)?.grip?.frame === edge) displaced = resolve(clock.moveEdge(id, 0));
  return clock.magnets.filter(m => displaced.magnets.some(n => n.kind === m.kind && n.frame === m.frame && n.label === m.label))
    .toSorted((a, b) => priority[a.kind] - priority[b.kind]);
}

export function tuningMagnetAt(raw: number, px: number, ticks: readonly Magnet[], held?: Magnet): Magnet | undefined {
  if (held && Math.abs(held.frame - raw) * px <= 10) return held;
  let distance = Infinity, nearest: Magnet | undefined;
  for (const tick of ticks) {
    const gap = Math.abs(tick.frame - raw) * px;
    if (gap <= 6 && gap < distance) { nearest = tick; distance = gap; }
  }
  return nearest;
}

/** Move by a frame or fitted beat, crossing a coarse authored grid to the next distinct representable edge. */
export function tuningNudge(clock: TuningClock, resolve: TuningLanesProps['resolve'], id: string, from: number, step: number) {
  const at = (request: number) => {
    const values = clock.moveEdge(id, request);
    return { values, frame: resolve(values).lanes.find(l => l.id === id)?.grip?.frame ?? from };
  };
  const desired = from + step, direction = Math.sign(step);
  const first = at(desired);
  if (first.frame !== from) return first;
  const bound = direction > 0 ? clock.frames : 0;
  if (at(bound).frame === from) return first;
  let low = 1, high = Math.abs(bound - from);
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (at(from + direction * mid).frame === from) low = mid + 1;
    else high = mid;
  }
  return at(from + direction * low);
}

const signed = (value: number) => value > 0 ? `+${value}` : String(value).replace('-', '−');

export function tuningHoldDelta(current: number, start: number, lane: TuningResolvedLane, fps: number, beat?: number): string {
  const frames = (current - start) * (lane.grip?.edge.grip === 'from' ? -1 : 1);
  const units = beat ? `${signed(Number((frames / beat).toFixed(2)))} beat · ` : '';
  return `Hold ${units}${signed(Number((frames / fps).toFixed(2)))} s`;
}

/** Unplaced controls apply throughout the piece. A collapsed span still has one seekable moment. */
export function tuningLaneAt(knob: TuningKnob, resolved: TuningClock): TuningResolvedLane {
  const lane = resolved.lanes.find(l => l.id === knob.id);
  const intervals = lane?.intervals.length ? lane.intervals : [{ from: 0, end: resolved.frames }];
  const runs: { from: number; end: number }[] = [];
  for (const interval of intervals.toSorted((a, b) => a.from - b.from)) {
    const from = Math.max(0, Math.min(resolved.frames - 1, interval.from));
    const end = Math.max(from + 1, Math.min(resolved.frames, interval.end));
    const previous = runs.at(-1);
    if (previous && from < previous.end) previous.end = Math.max(previous.end, end);
    else runs.push({ from, end });
  }
  return { ...lane, id: knob.id, intervals: runs };
}

/** A target can name its timing knob directly or meet an unplaced timing edge at an authored span boundary. */
export function tuningTargetEdges(clock: TuningClock, placed: readonly TuningKnob[]) {
  const intervals = placed.flatMap(knob => clock.lanes.find(l => l.id === knob.id)?.intervals ?? []);
  return clock.lanes.filter(lane => lane.grip && (placed.some(knob => knob.id === lane.id) ||
    intervals.some(span => span.from === lane.grip?.frame || span.end === lane.grip?.frame)));
}
