import type { useTuningTransport } from './use-tuning-transport.ts';
import type { ReactNode } from 'react';
import type { ResolvedTuning, TuningKnob, TuningResolvedLane, TuningTake, TuningTrack, TuningValues } from '#lib/platform/tuning/models/tuning.ts';

export type TuningClock = Omit<ResolvedTuning<never>, 'piece'>;
export type TuningAudition = { from: number; end: number; park: number; loop: boolean };
export type TuningLanesProps = {
  rulerOnly?: boolean;
  /** A comparison can outlast the current cut. Its ruler covers both takes. */
  timelineFrames?: number;
  disabled?: boolean;
  motionEnabled?: boolean;
  indexOpen?: boolean;
  stride?: ReactNode;
  previousEdge?: number;
  presets?: readonly TuningTake[];

  contextLanes?: readonly TuningTrack[];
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
  transport: ReturnType<typeof useTuningTransport>;
  shortcutsEnabled: boolean;
  groupId?: string;
  onSeek: (frame: number) => void;
};

/** Project landmarks lead the reference rows. A custom track also works in a viewer without built-in rows. */
export function visibleTuningTracks(authored: readonly TuningTrack[] = [], context: readonly TuningTrack[] = [], from: number, end: number) {
  const visible = (track: TuningTrack) => track.intervals.filter(i => i.from < end && i.end > from);
  const rows = (tracks: readonly TuningTrack[], project: boolean) => tracks.flatMap(track => {
    const intervals = visible(track);
    return intervals.length ? [{ label: track.label, intervals, project }] : [];
  });
  return [...rows(authored, true), ...rows(context, false)];
}

/** Positions a director can jump to: cuts, authored cue grips, fixed cues, and the picture and sound events they direct. */
export function tuningEditFrames(clock: TuningClock, scenes?: TuningTrack): number[] {
  const frames = [
    0, clock.frames - 1,
    ...(scenes?.intervals ?? []).flatMap(i => [i.from, i.end]),
    ...clock.magnets.filter(tick => tick.kind === 'cue').map(tick => tick.frame),
    ...clock.lanes.flatMap(lane => lane.grip ? [lane.grip.frame] : []),
    ...(clock.performances ?? []).flatMap(lane => lane.beats.map(beat => beat.frame)),
    ...(clock.tracks ?? []).flatMap(track => track.intervals.flatMap(i => [i.from, i.end])),
  ];
  return [...new Set(frames.filter(at => at >= 0 && at < clock.frames))].toSorted((a, b) => a - b);
}

/** Strictly past the current playhead, so coincident picture and sound cuts take one press. */
export function adjacentTuningEdit(edits: readonly number[], frame: number, direction: -1 | 1) {
  return direction < 0 ? edits.findLast(at => at < frame) : edits.find(at => at > frame);
}

export function tuningBeatLength(clock: TuningClock, frame: number): number | undefined {
  const beats = clock.magnets.filter(m => m.kind === 'beat').map(m => m.frame).toSorted((a, b) => a - b);
  if (beats.length < 2) return undefined;
  const index = Math.max(1, beats.findIndex(beat => beat > frame));
  if (frame >= beats[beats.length - 1]) return beats[beats.length - 1] - beats[beats.length - 2];
  return beats[index] - beats[index - 1];
}

export type BeatAddress = { performance: string; beat: string; values: TuningValues };

function beatAt(clock: TuningClock, marker: BeatAddress) {
  return clock.performances?.find(l => l.id === marker.performance)?.beats.find(b => b.id === marker.beat);
}

export function tuningGripFrame(clock: TuningClock, id: string, marker?: BeatAddress) {
  return marker ? beatAt(clock, marker)?.frame : clock.lanes.find(l => l.id === id)?.grip?.frame;
}

/** A drag uses the inverse and values caught on pointer-down, even as new candidates are resolved. */
export function moveTuningGrip(clock: TuningClock, id: string, frame: number, marker?: BeatAddress) {
  if (!marker) return clock.moveEdge(id, frame);
  const beat = beatAt(clock, marker);
  if (beat?.drag?.knob !== id) throw new Error(`Missing editable beat ${marker.performance}.${marker.beat}`);
  if (frame === beat.frame) return marker.values;
  return { ...marker.values, [id]: beat.drag.valueAtFrame(Math.max(0, Math.min(clock.frames - 1, frame))) };
}

type Magnet = TuningClock['magnets'][number];
const priority = { cue: 0, word: 1, beat: 2 };

/** Probe the binding once at grab. Only ticks that stayed put can attract the dragged cue. */
export function tuningReferenceTicks(clock: TuningClock, resolve: TuningLanesProps['resolve'], id: string, edge: number, marker?: BeatAddress): Magnet[] {
  let displaced = resolve(moveTuningGrip(clock, id, clock.frames, marker));
  if (tuningGripFrame(displaced, id, marker) === edge) displaced = resolve(moveTuningGrip(clock, id, 0, marker));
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
export function tuningNudge(clock: TuningClock, resolve: TuningLanesProps['resolve'], id: string, from: number, step: number, marker?: BeatAddress) {
  const at = (request: number) => {
    const values = moveTuningGrip(clock, id, request, marker);
    return { values, frame: tuningGripFrame(resolve(values), id, marker) ?? from };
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
