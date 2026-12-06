import type { PropertyDomain } from './property-domain.ts';
import type { TuningJson } from './tuning.ts';

type PropertyLayer<T> = {id: string; order: number; mode: 'add' | 'replace'; weight: number; value: T};

/** Fold active, masked contributions over the live base in their take's order. A zero delta can still be a replacement. */
export function composePropertyLayers<T extends TuningJson>(domain: PropertyDomain<T>, base: T, layers: readonly PropertyLayer<T>[]): T {
  const ordered = layers.toSorted((a,b) => a.order-b.order);
  let result = base;
  for (const [i,layer] of ordered.entries()) {
    if (!Number.isSafeInteger(layer.order) || ordered[i-1]?.order === layer.order) throw new Error('Ambiguous layer order at ' + layer.id);
    if (!(layer.weight >= 0 && layer.weight <= 1)) throw new Error('Invalid influence on ' + layer.id);
    if (!layer.weight) continue;
    if (layer.mode === 'replace') {
      if (!domain.validate(layer.value)) throw new Error('Replacement outside the domain on ' + layer.id);
      result = domain.mix(result,layer.value,layer.weight);
    } else {
      if (!domain.add) throw new Error('This property has no addition operation for ' + layer.id);
      result = domain.mix(result,domain.add(result,layer.value),layer.weight);
    }
  }
  return result;
}

type Source<T extends TuningJson> = {id: string; sample(frame: number): T};
type Sources = Readonly<Record<string,Source<TuningJson>>>;
type Reads<S extends Sources> = {readonly [K in keyof S]: (frame?: number) => ReturnType<S[K]['sample']>};

/** Name the only inputs a driver can sample. Reads use the current exposure unless the driver requests another. */
export function drivenProperty<S extends Sources, T extends TuningJson>(inputs: S, evaluate: (read: Reads<S>, frame: number) => T) {
  const entries = Object.entries(inputs);
  return {
    drivers: [...new Set(entries.map(([,source]) => source.id))],
    sample(frame: number) {
      // SAFETY: keys and return types come from exactly the same input record.
      const read = Object.fromEntries(entries.map(([key,source]) => [key,(at = frame) => source.sample(at)])) as Reads<S>;
      return evaluate(read,frame);
    },
  };
}
