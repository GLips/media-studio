import { repeatSpanFrames, type BoundAction } from './move-repeat.ts';
import type { BoundEvents } from './move-cue.ts';
import type { BoundProperty } from './move-property.ts';
import type { TuningBeat, TuningGroup, TuningJson, TuningKnob, TuningResolvedLane, TuningValues } from './tuning.ts';

export type DirectablePart = TuningGroup & { properties: readonly TuningKnob[] };
/** Declare an independently selectable object. Every control derives its address and owning row from these properties. */
export function directablePart({properties,...options}: Omit<TuningGroup,'knobs'> & {properties: readonly TuningKnob[]}): DirectablePart {
  return {...options, properties, knobs: properties};
}
type Control = Pick<TuningKnob, 'id'>;
/** Present a named action over its resolved, half-open span. Show its headline controls first and keep the rest in More. */
export function directionBeat({ controls, details, curve, ...beat }: Omit<TuningBeat, 'controls' | 'details' | 'curve'> & {
  controls: readonly Control[]; details?: readonly Control[]; curve?: Control;
}): TuningBeat {
  return { ...beat, controls: controls.map(k => k.id), details: details?.map(k => k.id), curve: curve?.id };
}
export type PerformanceBindings = {
  propertyTracks?: readonly BoundProperty[];
  actionStrips?: readonly BoundAction[];
  eventTracks?: readonly BoundEvents[];
};

export function validatePropertyGraph(knobs: readonly TuningKnob[], bindings: PerformanceBindings) {
  const declared = new Map(knobs.map(k => [k.id,k.editor.view]));
  const deps = new Map<string, readonly string[]>();
  for (const track of [...bindings.propertyTracks ?? [], ...bindings.eventTracks ?? [], ...bindings.actionStrips ?? []]) {
    if (!Number.isSafeInteger(track.from) || !Number.isSafeInteger(track.end) || track.from < 0 || track.end <= track.from) {
      throw new Error('Invalid appearance of ' + track.id);
    }
  }
  const bound = new Set<string>();
  function bind(id: string, view: TuningKnob['editor']['view']) {
    if (declared.get(id) !== view || bound.has(id)) throw new Error('Missing or duplicate property binding for ' + id);
    bound.add(id);
  }
  for (const p of bindings.propertyTracks ?? []) {bind(p.id,'property'); deps.set(p.id,p.drivers);}
  const actions = bindings.actionStrips ?? [];
  for (const s of actions) {
    bind(s.id,'strip');
    for (const leaf of s.writes) {
      if (declared.get(leaf) !== 'property') throw new Error('Unbound action mask: ' + s.id + ' → ' + leaf);
      deps.set(leaf,[...deps.get(leaf) ?? [],s.id]);
    }
  }
  for (const e of bindings.eventTracks ?? []) bind(e.id,'events');
  for (const [id, view] of declared) {
    if ((view === 'strip' || view === 'events' || view === 'property') && !bound.has(id)) throw new Error('Unbound performance property: ' + id);
  }
  const done = new Set<string>();
  function visit(id: string, path: readonly string[]) {
    if (done.has(id)) return;
    if (!declared.has(id) || path.includes(id)) throw new Error('Invalid property driver: ' + [...path,id].join(' → '));
    for (const source of deps.get(id) ?? []) visit(source,[...path,id]);
    done.add(id);
  }
  for (const id of deps.keys()) visit(id,[]);
}

/** Identity of the inputs that can affect this exposure. Structural edits follow the whole clock.
 * An input driving a different span remains live in that span, even when sampled there at an earlier time. */
export function propertyPictureInputs(values: TuningValues, bindings: PerformanceBindings, lanes: readonly TuningResolvedLane[] = []) {
  const tracks = bindings.propertyTracks ?? [], strips = bindings.actionStrips ?? [];
  const fields = new Map<string,(frame: number) => TuningJson>();
  for (const p of tracks) {
    fields.set(p.id,f => {
      const at = p.clock.toLocal(f);
      const inReach = p.layer.runs.some(r => at >= r.keys[0].at - r.before && (r.hold || at <= r.keys[r.keys.length-1].at + r.after));
      if (f < p.from || f >= p.end) return null;
      if (p.drivers.length) return [p.sample(f),inReach];
      return inReach ? p.sample(f) : null;
    });
  }
  for (const s of strips) {
    const {at} = s.placement;
    fields.set(s.id,f => f >= s.from + at && f < Math.min(s.end,s.from + at + repeatSpanFrames(s.placement,s.tailFrames)) ? s.placement : null);
  }
  for (const e of bindings.eventTracks ?? []) fields.set(e.id, f => {
    if (f < e.from || f >= e.end) return null;
    return e.pictureAt ? e.pictureAt(f-e.from,e.events) : e.events;
  });
  const samplers = Object.entries(values).map(([id,value]) => {
    const own = fields.get(id);
    if (own) return own;
    const lane = lanes.find(l => l.id === id);
    if (!lane?.intervals.length || lane.grip?.edge.changesSceneEnd) return () => value;
    return (f:number) => lane.intervals.some(i => f >= i.from && f < i.end) ? value : null;
  });
  const sampled = new Map<number,string>();
  return (frame: number) => {
    let key = sampled.get(frame);
    if (key === undefined) {
      key = JSON.stringify(samplers.map(sample => sample(frame)));
      sampled.set(frame,key);
    }
    return key;
  };
}
