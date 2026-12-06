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
export function validPropertyKeys<T extends TuningJson>(value: TuningJson, domain: PropertyDomain<T>): value is PropertyKeys<T> {
  if (!record(value) || value.version !== 1 || !Array.isArray(value.runs)) return false;
  const ids = new Set<string>();
  let last = -1;
  return value.runs.every((run: TuningJson) => {
    if (!record(run) || typeof run.id !== 'string' || !run.id || ids.has(run.id) || !frames(run.before) || !frames(run.after) ||
      (run.hold !== undefined && typeof run.hold !== 'boolean') || !Array.isArray(run.keys) || !run.keys.length) return false;
    ids.add(run.id);
    const keyIds = new Set<string>();
    return run.keys.every((key: TuningJson) => {
      if (!record(key) || (key.id !== undefined && typeof key.id !== 'string') || !frames(key.at) || key.at <= last || !domain.validate(key.value) ||
        (key.curve !== undefined && key.curve !== 'linear' && key.curve !== 'smooth' && key.curve !== 'hold')) return false;
      const keyId = typeof key.id === 'string' ? key.id : String(key.at);
      if (!keyId || keyIds.has(keyId)) return false;
      keyIds.add(keyId);
      last = key.at;
      return true;
    });
  });
}

function betweenKeys<T extends TuningJson>(run: PropertyRun<T>, at: number, domain: PropertyDomain<T>) {
  const next = run.keys.findIndex(key => key.at >= at);
  const b = run.keys[next];
  if (b.at === at) return b.value;
  const a = run.keys[next - 1], u = (at - a.at) / (b.at - a.at);
  if (a.curve === 'hold' || domain.discrete) return a.value;
  return domain.mix(a.value, b.value, a.curve === 'smooth' ? smooth(u) : u);
}

/** Give a moving source as a sampler. Fade from its position at entry and meet its position at release.
 * Chasing each intermediate source value can overshoot a mark and reverse on the way into it. */
export function samplePropertyKeys<T extends TuningJson>(layer: PropertyKeys<T>, at: number, base: T | ((frame: number) => T), domain: PropertyDomain<T>): T {
  const source = typeof base === 'function' ? base : () => base;
  let prior: PropertyRun<T> | undefined;
  const next = layer.runs.find(run => {
    if (at <= run.keys[run.keys.length - 1].at) return true;
    prior = run;
    return false;
  });
  if (next && next.keys[0].at <= at) return betweenKeys(next, at, domain);
  const last = prior?.keys.at(-1);
  function leaving(frame: number) {
    if (!last || !prior) return source(frame);
    if (prior.hold) return last.value;
    const end = last.at + prior.after;
    if (frame >= end) return source(frame);
    if (domain.discrete) return last.value;
    if (sameTuningValue(source(last.at), last.value)) return source(frame);
    return domain.mix(last.value, source(end), smooth((frame - last.at) / prior.after));
  }
  if (next && !domain.discrete) {
    const first = next.keys[0];
    const start = Math.max(0, first.at - next.before, last?.at ?? 0);
    if (at > start && !sameTuningValue(leaving(first.at), first.value)) {
      return domain.mix(leaving(start), first.value, smooth((at - start) / (first.at - start)));
    }
  }
  return leaving(at);
}

/** Insert or update a key, extending an existing run unless a new passage was requested. */
export function setPropertyKey<T extends TuningJson>(layer: PropertyKeys<T>, at: number, value: T, runId?: string | null): PropertyKeys<T> {
  if (!frames(at)) throw new Error('A key needs a nonnegative whole exposure');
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
