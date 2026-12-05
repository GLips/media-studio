import { textsMurmur128Hex } from '#lib/platform/hash/models/murmur128.ts';
import type { TuningJson, TuningKnob, TuningSnapshot, TuningValues } from './tuning.ts';

/** Copy JSON in stable key order at every depth. Refuse values JSON.stringify would silently change. */
function canonicalJson(value: TuningJson): TuningJson {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value === 0 ? 0 : value;
  if (Array.isArray(value)) return Array.from(value, canonicalJson);
  if (typeof value !== 'object' || value === null) throw new Error('Tuning values must be finite JSON');
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new Error('Expected a plain tuning object');
  const fields: [string, TuningJson][] = Object.entries(value);
  return Object.fromEntries(fields.toSorted(([a], [b]) => a < b ? -1 : 1).map(([key, field]) => [key, canonicalJson(field)]));
}

/** Compare authored or saved values, including objects whose fields arrived in a different order. */
export function sameTuningValue(a: TuningJson, b: TuningJson): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  return JSON.stringify(canonicalJson(a)) === JSON.stringify(canonicalJson(b));
}

/** Validate a complete set, including project-defined domains. Missing, repeated and unknown IDs are errors. */
export function canonicalTuningValues(knobs: readonly TuningKnob[], values: TuningValues): TuningValues {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('Expected a tuning values object');
  const ids = new Set<string>();
  const entries = knobs.map(({ id, editor }) => {
    if (ids.has(id)) throw new Error(`Duplicate tuning knob: ${id}`);
    ids.add(id);
    if (!Object.hasOwn(values, id)) throw new Error(`Missing tuning knob: ${id}`);
    const value = canonicalJson(values[id]);
    if (!editor.validate(value)) throw new Error(`Invalid tuning value for ${id}`);
    return [id, value] as const;
  });
  for (const id of Object.keys(values)) if (!ids.has(id)) throw new Error(`Unknown tuning knob: ${id}`);
  return Object.fromEntries(entries.toSorted(([a], [b]) => a < b ? -1 : 1));
}

/** The complete canonical starting values of a piece. */
export function initialTuningValues(knobs: readonly TuningKnob[]): TuningValues {
  return canonicalTuningValues(knobs, Object.fromEntries(knobs.map(k => [k.id, k.initial])));
}

/** Identity of a particular landing, including subject, epoch and revision, independent of JSON key order. */
export function tuningSnapshotDigest(snapshot: TuningSnapshot): string {
  return textsMurmur128Hex(JSON.stringify(canonicalJson(snapshot)));
}
