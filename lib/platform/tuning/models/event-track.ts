import type { PropertySpan } from './property-track.ts';
import { defineTuningKnob } from './tuning-knobs.ts';
import type { TuningJson, TuningPlacement, TuningValues } from './tuning.ts';

export type TrackEvent = {id: string; frame: number};
export type EventEdits = {version: 1; moves: Readonly<Record<string,number>>; added?: readonly TrackEvent[]; removed?: readonly string[]};
const eventId = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const frameNumber = (v: TuningJson): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
function validEvents(v: TuningJson): v is EventEdits {
  if (!v || typeof v !== 'object' || !('version' in v) || v.version !== 1 || !('moves' in v) || !v.moves || typeof v.moves !== 'object' || Array.isArray(v.moves)) return false;
  const added = 'added' in v ? v.added : [], removed = 'removed' in v ? v.removed : [];
  if (!Array.isArray(added) || !Array.isArray(removed) || new Set(removed).size !== removed.length || !removed.every(eventId)) return false;
  const ids = new Set<string>();
  return Object.entries(v.moves).every(([id,f]) => id && frameNumber(f)) && added.every((event: TuningJson) => {
    if (!event || typeof event !== 'object' || !('id' in event) || typeof event.id !== 'string' || !event.id || ids.has(event.id) ||
      !('frame' in event) || !frameNumber(event.frame)) return false;
    ids.add(event.id);
    return true;
  });
}

/** An object's editable occurrences. Persist offsets from the appearance start, keyed by stable authored event IDs. */
export function eventTrack(id: string, options: {label: string; description?: string; placements?: readonly TuningPlacement[]; locked?: readonly string[]; fixed?: boolean}) {
  const initial: EventEdits = {version: 1, moves: {}};
  const locked = new Set(options.locked);
  const knob = defineTuningKnob<EventEdits>(id, {...options, initial}, {view: 'events', extremes: [initial], validate: (v): v is EventEdits =>
    validEvents(v) && (!options.fixed || (!v.added?.length && !v.removed?.length)) && !Object.keys(v.moves).some(k => locked.has(k)) && !v.removed?.some(k => locked.has(k))});
  const move = (value: EventEdits, key: string, localFrame: number): EventEdits => {
    if (locked.has(key) || !frameNumber(localFrame)) throw new Error('Invalid move on ' + id);
    return {...value, moves: {...value.moves, [key]: localFrame}};
  };
  function schedule(value: EventEdits, base: readonly TrackEvent[], end: number, bounds?: BoundEvents['bounds']) {
    const seen = new Set<string>();
    const added = new Set(value.added?.map(e => e.id));
    const edited = (event: TrackEvent) => Number(added.has(event.id) || Object.hasOwn(value.moves,event.id));
    const candidates = [...base,...value.added ?? []].filter(e => !value.removed?.includes(e.id)).map(event => {
      if (seen.has(event.id) || !event.id || !frameNumber(event.frame)) throw new Error('Invalid or duplicate event on ' + id);
      seen.add(event.id);
      const requested = Object.hasOwn(value.moves,event.id) ? value.moves[event.id] : event.frame;
      const limit = bounds?.(event.id);
      return {id: event.id, frame: limit ? Math.max(limit.min, Math.min(limit.max, requested)) : requested};
    }).toSorted((a,b) => edited(a)-edited(b));
    const live = new Map<number,TrackEvent>(), parked: TrackEvent[] = [];
    for (const event of candidates) {
      if (event.frame >= end || live.has(event.frame)) {
        if (!edited(event) && live.has(event.frame)) throw new Error('Coincident authored events on ' + id);
        parked.push(event);
      } else live.set(event.frame,event);
    }
    return {events: [...live.values()].toSorted((a,b) => a.frame-b.frame), parked};
  }
  const frames = (value: EventEdits, base: readonly TrackEvent[], end: number, bounds?: BoundEvents['bounds']) =>
    schedule(value,base,end,bounds).events;
  return {...knob, fixed: options.fixed ?? false, locked, move, frames, schedule};
}

export type BoundEvents = PropertySpan & {id: string; label: string; events: readonly TrackEvent[]; parked?: readonly TrackEvent[]; pictureAt?(localFrame: number, events: readonly TrackEvent[]): TuningJson; locked: ReadonlySet<string>; edits: EventEdits; fixed: boolean; bounds?:(id:string)=>{min:number;max:number}; relativeTo?: number; missing: readonly string[]};
/** Resolve event edits on the candidate clock. Supply relativeTo (an absolute frame) to direct a delay from a preceding moment. */
export function bindEventTrack(track: ReturnType<typeof eventTrack>, values: TuningValues, spec: PropertySpan & Pick<BoundEvents, 'bounds'|'pictureAt'|'relativeTo'> & {events: readonly TrackEvent[]}): BoundEvents {
  const edits = values[track.id];
  if (!track.editor.validate(edits)) throw new Error('Invalid events on ' + track.id);
  const {events,parked} = track.schedule(edits, spec.events, spec.end-spec.from, spec.bounds);
  return {...spec, id: track.id, label: track.label, locked: track.locked, fixed: track.fixed, edits, events, parked,
    missing: Object.keys(edits.moves).filter(k => ![...events,...parked].some(e => e.id === k))};
}
