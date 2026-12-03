import type { TechniqueDrawingAccess, TechniqueSheetSoFar } from './technique-step.ts';
import type { Subject } from '#lib/paint/subject/models/subject.ts';
import { hashRandom } from '#lib/picture/motion/models/random.ts';
import type { SubjectSurfaceAddress } from '#lib/paint/subject/models/subject-evidence.ts';

/** Independent birth drawings for a phase-local index. Renewal 0 holds the phase key. Between 0 and 1 each slot selects one of at most two births.
 * At renewal 1 the technique replans every drawing and needs no birth bank.
 */
export function techniqueSurfaceBirths(index: number, renewal: number) {
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isFinite(renewal) || renewal < 0 || renewal > 1) throw new Error('surface strokes need a nonnegative drawing index and renewal in [0, 1]');
  if (renewal === 1) return { indices: [], forSlot: () => index };
  if (renewal === 0) return { indices: [0], forSlot: () => 0 };
  const unit = 2 ** 32, rate = BigInt(Math.min(unit - 1, Math.max(1, Math.round(renewal * unit))));
  const scale = BigInt(unit), clock = BigInt(index) * rate, low = clock / scale, fraction = Number(clock % scale) / unit;
  const birth = (generation: bigint) => generation ? Number((generation - 1n) * scale / rate + 1n) : 0;
  const older = birth(low), newer = fraction ? birth(low + 1n) : older;
  return { indices: older === newer ? [older] : [older, newer], forSlot: (slot: string) => hashRandom(slot) + fraction >= 1 ? newer : older };
}

/** Lifetime group for staggered renewal. The neutral cell width is extent × pitch and stays fixed across poses.
 * techniqueSurfaceSites measures a separate material spacing from each side's projected page scale for new paint.
 */
export function techniqueSurfaceSlot(address: SubjectSurfaceAddress, pass: number, pitch: number) {
  const step = address.extent * pitch;
  if (!(step > 0)) throw new Error('a surface slot needs a positive pitch and piece extent');
  return JSON.stringify([address.subject, address.part, address.piece, address.side, pass, ...address.rest.map(v => Math.floor(v / step))]);
}

/** Three completed birth plans per source and draw scope. A canvas read that interrupts a birth leaves it unpublished. */
export function techniqueSurfaceBanks<T>() {
  const sources = new WeakMap<object, Map<string, Map<string, T>>>();
  return (drawings: TechniqueDrawingAccess, indices: readonly number[], build: (subject: Subject, before: TechniqueSheetSoFar, index: number) => T) => {
    let scopes = sources.get(drawings.source);
    if (!scopes) { scopes = new Map(); sources.set(drawings.source, scopes); }
    let saved = scopes.get(drawings.scope);
    if (!saved) { saved = new Map(); scopes.set(drawings.scope, saved); }
    const banks = new Map<number, T>();
    for (const index of indices) {
      const key = drawings.indexed(index).token;
      const value = saved.get(key) ?? drawings.at(index, (subject, before) => build(subject, before, index));
      if (saved.has(key)) saved.delete(key);
      saved.set(key, value);
      if (saved.size > 3) saved.delete(saved.keys().next().value!);
      banks.set(index, value);
    }
    return banks;
  };
}
