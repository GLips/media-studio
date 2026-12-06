import type { PropertyDomain } from './property-domain.ts';
import { samplePropertyKeys, setPropertyKey, validPropertyKeys, type PropertyKeys } from './property-keys.ts';
import { nearestOnPath } from './pose-handle.ts';
import { defineTuningKnob } from './tuning-knobs.ts';
import type { TuningCanvasGrip, TuningJson, TuningKnob, TuningPlacement, TuningPoint, TuningValues } from './tuning.ts';

type MoveDomain<T extends TuningJson> = PropertyDomain<T> & { readonly part?: string };

export type PropertyTrack<T extends TuningJson> = TuningKnob<PropertyKeys<T>> & {
  domain: MoveDomain<T>; drivers: readonly string[];
  sample(layer: PropertyKeys<T>, frame: number, base: T | ((localFrame: number) => T), firstExposure?: number): T;
};

/** A directable leaf. Its persisted value contains director keys only; the project supplies its live base. */
export function moveProperty<T extends TuningJson>(id: string, options: {
  /** A beat-relative clock may have drawings before its origin. Ordinary appearance clocks begin at zero. */
  preroll?: true;
  label: string; description?: string; domain: MoveDomain<T>; placements?: readonly TuningPlacement[]; drivers?: readonly string[];
}): PropertyTrack<T> {
  const {domain} = options;
  const empty: PropertyKeys<T> = {version: 1, runs: []};
  const extremes = domain.extremes.map(value => setPropertyKey(empty, 0, value));
  const knob = defineTuningKnob<PropertyKeys<T>>(id, {...options, initial: empty, unit: domain.unit}, {
    view: 'property', min: domain.min, max: domain.max, step: domain.step, narrowReason: domain.narrowReason,
    validate: (value): value is PropertyKeys<T> => validPropertyKeys(value, domain, options.preroll ? -Infinity : 0), extremes,
  });
  return {...knob, domain, drivers: options.drivers ?? [], sample: (layer, frame, base, firstExposure) => samplePropertyKeys(layer, frame, base, domain, firstExposure)};
}

export type PropertySpan = {from: number; end: number};
export type PropertyClock = { id?: string; toLocal(absoluteFrame: number): number; toFrame(localFrame: number): number };
type DirectedTravel = PropertySpan & {direction: 'increasing' | 'decreasing'};
export type BoundProperty = PropertySpan & {
  /** Span in which the final drawn property must keep travelling in the named direction. */
  travel?: DirectedTravel;
  extremes: readonly TuningJson[];
  id: string; label: string; drivers: readonly string[]; layer: PropertyKeys;
  channels?: readonly {label:string; min:number; max:number; read(value:TuningJson):number}[];
  part?: string; accepts(value: TuningJson): boolean; choices?: readonly TuningJson[]; unit?: string;
  clock: PropertyClock; min?: number; max?: number; step?: number;
  base(frame: number): TuningJson; sample(frame: number): TuningJson;
  key(frame: number, value: TuningJson, runId?: string | null): TuningValues;
  grip(frame: number): TuningCanvasGrip | null;
  guide?(frame: number): readonly TuningPoint[];
  move(frame: number, point: TuningPoint): TuningValues;
};

/** Bind the same base and clock used by the scene to its graph and optional on-picture handle. */
export function bindMoveProperty<T extends TuningJson>(track: PropertyTrack<T>, values: TuningValues, spec: PropertySpan & {
  travel?: DirectedTravel; base(localFrame: number): T; clock?: PropertyClock; target?: string; aspect?: number;
  project?(frame: number, value: T): TuningPoint | null;
  invert?(frame: number, point: TuningPoint, current: T): T;
}): BoundProperty {
  const {domain, id, label} = track, layer = values[id];
  if (!track.editor.validate(layer)) throw new Error('Invalid director layer for ' + id);
  const clock = spec.clock ?? {id:'appearance-frames',toLocal: (f: number) => f-spec.from, toFrame: (f: number) => f+spec.from};
  const first = clock.toLocal(spec.from), last = clock.toLocal(spec.end - 1);
  const source = (local: number) => spec.base(Math.max(first, Math.min(last, local)));
  const sample = (f: number) => track.sample(layer, clock.toLocal(f), source, first);
  const key = (f: number, value: TuningJson, runId?: string | null) => {
    if (f < spec.from || f >= spec.end || !domain.validate(value)) throw new Error('Invalid key on ' + label);
    return {...values, [id]: setPropertyKey(layer, Math.round(clock.toLocal(f)), value, runId, first)};
  };
  let cachedPath: { frame: number; stops: { value: number; at: TuningPoint }[] } | undefined;
  function path(frame: number) {
    if (cachedPath?.frame === frame) return cachedPath.stops;
    const {min, max} = domain;
    if (min === undefined || max === undefined || !spec.project) throw new Error('Supply a picture inverse for ' + label);
    const current = sample(frame);
    const samples = Array.from({length: 65}, (_, i) => min + (max - min) * i / 64);
    if (typeof current === 'number') samples.push(current);
    const stops = [];
    for (const value of [...new Set(samples)].toSorted((a,b) => a-b)) {
      if (!domain.validate(value)) continue;
      const at = spec.project(frame, value);
      if (!at) continue;
      if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) throw new Error('Invalid projection for ' + label);
      stops.push({at, value});
    }
    cachedPath = {frame, stops};
    return stops;
  }
  function invert(frame: number, point: TuningPoint, current: T) {
    if (spec.invert) return spec.invert(frame, point, current);
    const {min, max, step} = domain;
    if (typeof current !== 'number' || min === undefined || max === undefined) throw new Error('Supply a picture inverse for ' + label);
    const result = nearestOnPath(path(frame), point, current, spec.aspect ?? 1);
    if (!step) return result;
    const grid = Math.max(min, Math.min(max, Number((min + Math.round((result - min) / step) * step).toPrecision(14))));
    return Math.abs(max-result) < Math.abs(grid-result) ? max : grid;
  }
  const target = spec.target ?? track.placements.find(p => p.target)?.target ?? label;
  return {id, label, ...spec, layer, clock, extremes: domain.extremes, drivers: track.drivers, min: domain.min, max: domain.max, step: domain.step,
    channels: domain.channels?.map(channel => ({label:channel.label,min:channel.min,max:channel.max,
      read: (value:TuningJson) => domain.validate(value) ? channel.read(value) : NaN})),
    part: domain.part, accepts: value => domain.validate(value), choices: domain.discrete ? domain.extremes : undefined, unit: domain.unit,
    sample, base: f => spec.base(clock.toLocal(f)), key,
    grip(f) {
      if (!spec.project || f < spec.from || f >= spec.end) return null;
      const at = spec.project(f, sample(f));
      if (at && (!Number.isFinite(at.x) || !Number.isFinite(at.y))) throw new Error('Invalid projection for ' + label);
      if (!at || at.x < 0 || at.y < 0 || at.x > 1 || at.y > 1) return null;
      return {knob: id, label, target, at, axis: 'both'};
    },
    guide: spec.project && domain.min !== undefined && domain.max !== undefined
      ? f => path(f).map(stop => stop.at) : undefined,
    move: (f, point) => key(f, invert(f, point, sample(f))),
  };
}
