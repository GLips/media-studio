import { performance, type Move } from './move.ts';
import type { PropertyDomain } from './property-domain.ts';
import { sameTuningValue } from './tuning-values.ts';
import type { TuningJson } from './tuning.ts';

export type PropertyCurve = 'linear' | 'smooth' | 'hold';
export type PropertyKey<T extends TuningJson = TuningJson> = { id?: string; at: number; value: T; curve?: PropertyCurve };
export type PropertyRun<T extends TuningJson = TuningJson> = {
  id: string; before: number; after: number; hold?: boolean; keys: readonly PropertyKey<T>[];
};
export type PropertyKeys<T extends TuningJson = TuningJson> = { version: 1; runs: readonly PropertyRun<T>[] };

const frames = (n: TuningJson | undefined): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const record = (v: TuningJson): v is { readonly [k: string]: TuningJson } => !!v && typeof v === 'object' && !Array.isArray(v);
const smooth = (u: number) => u * u * (3 - 2 * u);

/** Validate a saved key layer, including the identity and order of its independent passages. */
export function validPropertyKeys<T extends TuningJson>(value: TuningJson, domain: PropertyDomain<T>, firstExposure = 0): value is PropertyKeys<T> {
  if (!record(value) || value.version !== 1 || !Array.isArray(value.runs)) return false;
  const ids = new Set<string>();
  let last = -Infinity;
  return value.runs.every((run: TuningJson) => {
    if (!record(run) || typeof run.id !== 'string' || !run.id || ids.has(run.id) || !frames(run.before) || !frames(run.after) ||
      (run.hold !== undefined && typeof run.hold !== 'boolean') || !Array.isArray(run.keys) || !run.keys.length) return false;
    ids.add(run.id);
    const keyIds = new Set<string>();
    return run.keys.every((key: TuningJson) => {
      if (!record(key) || (key.id !== undefined && typeof key.id !== 'string') || typeof key.at !== 'number' || !Number.isSafeInteger(key.at) || key.at < firstExposure || key.at <= last || !domain.validate(key.value) ||
        (key.curve !== undefined && key.curve !== 'linear' && key.curve !== 'smooth' && key.curve !== 'hold')) return false;
      const keyId = typeof key.id === 'string' ? key.id : String(key.at);
      if (!keyId || keyIds.has(keyId)) return false;
      keyIds.add(keyId);
      last = key.at;
      return true;
    });
  });
}

/** Translate the director's dragged marks into moves. The time outside an edit belongs to the source. */
export function samplePropertyKeys<T extends TuningJson>(layer: PropertyKeys<T>, at: number,
  base: T | ((frame: number) => T), domain: PropertyDomain<T>, firstExposure = 0): T {
  const source = typeof base === 'function' ? base : () => base;
  let lower = source;
  let previousEnd = firstExposure;
  for (const run of layer.runs) {
    const first = run.keys[0], last = run.keys[run.keys.length - 1];
    const entry = domain.discrete ? first.at : Math.max(previousEnd, first.at - run.before);
    if (at < entry) break;
    previousEnd = last.at;
    const release = last.at + run.after;
    const underneath = lower;
    const moves: Move<T>[] = [];
    // Landing on the source is a transparent edit. A moving source must keep its velocity.
    if (!sameTuningValue(underneath(first.at), first.value)) {
      moves.push({ at: entry, duration: first.at - entry, to: first.value, ease: smooth });
    }
    for (let i = 1; i < run.keys.length; i++) {
      const before = run.keys[i - 1], next = run.keys[i];
      const start = before.curve === 'hold' || domain.discrete ? next.at : before.at;
      moves.push({ at: start, duration: next.at - start, to: next.value,
        ease: before.curve === 'smooth' ? smooth : undefined });
    }
    const pose = performance(underneath, moves, domain.mix);
    if (run.hold) {
      const endPose = pose(last.at);
      lower = f => f >= last.at ? endPose : pose(f);
    } else {
      const unchanged = sameTuningValue(source(last.at), pose(last.at));
      const leave = domain.discrete ? release : last.at;
      const exit = unchanged ? source : performance(pose, [
        { at: leave, duration: release - leave, to: source(release), ease: smooth },
      ], domain.mix);
      lower = f => {
        if (f <= last.at) return pose(f);
        return f >= release ? source(f) : exit(f);
      };
    }
  }
  return lower(at);
}

/** Insert or update a key, extending an existing run unless a new passage was requested. */
export function setPropertyKey<T extends TuningJson>(layer: PropertyKeys<T>, at: number, value: T, runId?: string | null, firstExposure = 0): PropertyKeys<T> {
  if (!Number.isSafeInteger(at) || at < firstExposure) throw new Error('A key needs a whole exposure on its clock');
  const distance = (r: PropertyRun<T>) => Math.max(0, r.keys[0].at - at, at - r.keys[r.keys.length - 1].at);
  const nearest = layer.runs.toSorted((a, b) => distance(a) - distance(b))[0];
  const inside = layer.runs.find(r => distance(r) === 0);
  const selected = inside ?? (runId === undefined ? nearest : layer.runs.find(r => r.id === runId));
  if (selected && !layer.runs.some(r => r !== selected && r.keys[0].at > Math.min(selected.keys[0].at, at)
    && r.keys[0].at < Math.max(selected.keys.at(-1)!.at, at))) {
    const prior = selected.keys.find(k => k.at === at);
    let id = prior?.id ?? 'k'+at;
    while (selected.keys.some(k => k !== prior && k.id === id)) id += '-new';
    const keys = [...selected.keys.filter(k => k.at !== at), { ...prior, id, at, value }].toSorted((a,b) => a.at - b.at);
    return {version: 1, runs: layer.runs.map(r => r === selected ? {...r, keys} : r)};
  }
  let id = 'run-1';
  for (let i = 2; layer.runs.some(r => r.id === id); i++) id = 'run-' + i;
  const run = {id, before: 3, after: 3, keys: [{id: 'k'+at, at, value}]};
  return {version: 1, runs: [...layer.runs, run].toSorted((a,b) => a.keys[0].at - b.keys[0].at)};
}
