import type { BoundEvents } from './move-cue.ts';
import type { BoundProperty } from './move-property.ts';
import type { TuningJson } from './tuning.ts';

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Retime a key on the drawing's own clock, keeping explicit run boundaries and key order intact. */
export function retimePropertyKey(track: BoundProperty, run: string, index: number, frame: number, value: TuningJson) {
  const all = track.layer.runs.flatMap(r => r.keys);
  const selected = track.layer.runs.find(r => r.id === run)?.keys[index];
  if (!selected || !track.accepts(value)) throw new Error('Invalid key for ' + track.id);
  const i = all.indexOf(selected);
  const start = Math.max(track.clock.toLocal(track.from), (all[i-1]?.at ?? -Infinity) + 1);
  const end = Math.min(track.clock.toLocal(track.end - 1), (all[i+1]?.at ?? Infinity) - 1);
  const at = clamp(Math.round(track.clock.toLocal(frame)), start, end);
  const layer = {...track.layer, runs: track.layer.runs.map(r => r.id !== run ? r :
    {...r, keys: r.keys.map((k, n) => n === index ? {...k, at, value} : k)})};
  return {value: layer, frame: track.clock.toFrame(at)};
}

/** Only explicit bounds constrain an event. Other tracks can cross it freely. Coincident attacks have no duration. */
export function retimeTrackEvent(track: BoundEvents, event: string, frame: number) {
  const current = track.events.find(e => e.id === event);
  if (!current || track.locked.has(event)) throw new Error('Invalid editable event on ' + track.id);
  const bounds = track.bounds?.(event);
  let at = clamp(Math.round(frame) - track.from, Math.max(0, bounds?.min ?? 0), Math.min(track.end-track.from-1, bounds?.max ?? Infinity));
  const occupied = new Set(track.events.filter(e => e.id !== event).map(e => e.frame));
  const toward = Math.sign(current.frame-at);
  while (at !== current.frame && occupied.has(at)) at += toward;
  return {frame: at+track.from, value: {...track.edits, moves: {...track.edits.moves, [event]: at}}};
}
