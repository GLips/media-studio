// graph-transfer.ts: structured clone for two processes with no port between them (a render's Node side handing a
// page what it prepared), alike in Node and the browser. Sharing survives (cycles too), as do Maps, Sets and typed
// arrays; an object the sender names external crosses as its name, and the receiver gives its own.
//
// The buffer: a u32 header length, the header (JSON: typed arrays' layout, records' shapes, the graph), then each
// typed array's bytes, 8-aligned, unpacked as views of the one buffer. In the graph a non-primitive is a list led by
// a tag, a record by its shape's index past the tags, so a record's keys are written once a shape.

const TYPED_ARRAYS = {
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array,
} as const;
type TypedArrayName = keyof typeof TYPED_ARRAYS;
const TYPED_ARRAY_NAMES: readonly TypedArrayName[] = [
  'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array',
];
type GraphTypedArray = InstanceType<(typeof TYPED_ARRAYS)[TypedArrayName]>;

/** A record of graph data, by field. */
export type GraphTransferRecord<E extends object = never> = { readonly [field: string]: GraphTransferValue<E> };
/**
 * What a graph holds: data, typed arrays, lists, records, Maps and Sets of them, and externals `E`, which cross by
 * name (packGraph's `externalOf`).
 */
export type GraphTransferValue<E extends object = never> =
  | string | number | boolean | null | undefined | E | GraphTypedArray | readonly GraphTransferValue<E>[] | GraphTransferRecord<E>
  | ReadonlyMap<GraphTransferValue<E>, GraphTransferValue<E>> | ReadonlySet<GraphTransferValue<E>>;
/** A graph's value that's an object: what packGraph's `externalOf` is asked about. */
export type GraphTransferContainer<E extends object> = Exclude<GraphTransferValue<E>, string | number | boolean | null | undefined>;

/**
 * A graph packGraph packed, `T` naming what was packed and `E` its externals, for unpackGraph to give back: the buffer
 * itself can't say.
 */
export type PackedGraph<T, E extends object = never> = ArrayBuffer & { readonly packedGraphOf?: T; readonly packedExternalsOf?: E };

const TAG = { list: 0, ref: 1, typed: 2, map: 3, set: 4, number: 5, undefined: 6, shared: 7, external: 8 } as const;
/** The first index a record's shape takes: below it, the tags. */
const SHAPES_FROM = 16;

type Encoded = string | number | boolean | null | Encoded[];
type GraphHeader = { readonly arrays: readonly (readonly [TypedArrayName, number, number])[]; readonly shapes: readonly (readonly string[])[]; readonly graph: Encoded };

const aligned = (at: number) => Math.ceil(at / 8) * 8;

const isGraphTransferContainer = <E extends object>(value: GraphTransferValue<E>): value is GraphTransferContainer<E> => typeof value === 'object' && value !== null;
const isEncodedNumber = (value: Encoded): value is number => typeof value === 'number';
const isEncodedList = (value: Encoded): value is Encoded[] => Array.isArray(value);
const isTypedArray = <E extends object>(value: GraphTransferContainer<E>): value is GraphTypedArray => ArrayBuffer.isView(value);
const isGraphMap = <E extends object>(value: GraphTransferContainer<E>): value is ReadonlyMap<GraphTransferValue<E>, GraphTransferValue<E>> => value instanceof Map;
const isGraphSet = <E extends object>(value: GraphTransferContainer<E>): value is ReadonlySet<GraphTransferValue<E>> => value instanceof Set;
const isGraphList = <E extends object>(value: GraphTransferContainer<E>): value is readonly GraphTransferValue<E>[] => Array.isArray(value);

/** Whether `value`, no external, is a record the transfer packs field by field: a plain object, or one with no prototype. */
function isGraphRecord<E extends object>(value: GraphTransferContainer<E>): value is GraphTransferRecord<E> {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function typedArrayName(array: ArrayBufferView): TypedArrayName {
  const name = TYPED_ARRAY_NAMES.find((each) => array instanceof TYPED_ARRAYS[each]);
  if (!name) throw new Error(`graph transfer: a ${array.constructor.name} isn't a typed array it carries`);
  return name;
}

/** The encoded number at `encoded[at]`. */
function encodedIndex(encoded: Encoded[], at: number): number {
  const value = encoded[at];
  if (!isEncodedNumber(value)) throw new Error(`graph transfer: expected an index, found ${JSON.stringify(value)}`);
  return value;
}

/** What an object's fields or entries hold, for the walk finding shared objects. */
function graphChildren<E extends object>(value: GraphTransferContainer<E>): Iterable<GraphTransferValue<E>> {
  if (isGraphMap(value)) return [...value].flat();
  if (isGraphSet(value) || isGraphList(value)) return value;
  if (isTypedArray(value)) return [];
  return isGraphRecord(value) ? Object.values(value) : [];
}

/** Every object reachable from `root` met more than once, which the graph numbers so it unpacks as one. */
function sharedGraphObjects<E extends object>(root: GraphTransferValue<E>, externalOf: (value: GraphTransferContainer<E>) => string | undefined): ReadonlySet<GraphTransferContainer<E>> {
  const seen = new Set<GraphTransferContainer<E>>(), shared = new Set<GraphTransferContainer<E>>(), stack = [root];
  while (stack.length) {
    const value = stack.pop()!;
    if (!isGraphTransferContainer(value)) continue;
    if (seen.has(value)) shared.add(value);
    else {
      seen.add(value);
      if (externalOf(value) === undefined) stack.push(...graphChildren(value));
    }
  }
  return shared;
}

/**
 * `root` packed into one buffer (unpackGraph reads it), each object `externalOf` names crossing as that name. Throws
 * on anything else that isn't a GraphTransferValue: a class's instance, a function, a symbol. `T` is what the caller
 * holds, whose type may admit more than its value does (an optional callback left out).
 */
export function packGraph<T, E extends object = never>(root: T, { externalOf = () => undefined }: { readonly externalOf?: (value: GraphTransferContainer<E>) => string | undefined } = {}): PackedGraph<T, E> {
  // SAFETY: the walk below checks each value as it meets it, throwing on any that isn't a GraphTransferValue.
  const graphRoot = root as GraphTransferValue<E>;
  const shared = sharedGraphObjects(graphRoot, externalOf), ids = new Map<GraphTransferContainer<E>, number>(), shapes = new Map<string, number>(), shapeKeys: string[][] = [];
  const arrays: GraphTypedArray[] = [];
  const shapeOf = (keys: string[]) => {
    const text = keys.join('\u0000');
    let index = shapes.get(text);
    if (index === undefined) {
      index = shapeKeys.push(keys) - 1;
      shapes.set(text, index);
    }
    return index;
  };
  const encodeObject = (value: GraphTransferContainer<E>): Encoded => {
    const external = externalOf(value);
    if (external !== undefined) return [TAG.external, external];
    if (isTypedArray(value)) {
      typedArrayName(value);
      return [TAG.typed, arrays.push(value) - 1];
    }
    if (isGraphMap(value)) return [TAG.map, ...[...value].flatMap(([key, entry]) => [encode(key), encode(entry)])];
    if (isGraphSet(value)) return [TAG.set, ...[...value].map(encode)];
    if (isGraphList(value)) return [TAG.list, ...value.map(encode)];
    if (!isGraphRecord(value)) throw new Error(`graph transfer: a ${value.constructor.name} isn't plain data`);
    const keys = Object.keys(value), encoded: Encoded[] = [SHAPES_FROM + shapeOf(keys)];
    for (const key of keys) encoded.push(encode(value[key]));
    return encoded;
  };
  function encode(value: GraphTransferValue<E>): Encoded {
    if (value === undefined) return [TAG.undefined];
    if (!isGraphTransferContainer(value)) {
      if (!isEncodedNumber(value) || (Number.isFinite(value) && !Object.is(value, -0))) return value;
      return [TAG.number, Object.is(value, -0) ? '-0' : String(value)];
    }
    const id = ids.get(value);
    if (id !== undefined) return [TAG.ref, id];
    if (!shared.has(value)) return encodeObject(value);
    // Numbered before its fields are encoded, as unpacking numbers it before reading them, so a cycle refers back.
    ids.set(value, ids.size);
    return [TAG.shared, encodeObject(value)];
  }
  const graph = encode(graphRoot);
  let end = 0;
  const layout = arrays.map((array) => {
    const at = aligned(end);
    end = at + array.byteLength;
    return [typedArrayName(array), at, array.length] as const;
  });
  const header = new TextEncoder().encode(JSON.stringify({ arrays: layout, shapes: shapeKeys, graph } satisfies GraphHeader)), start = aligned(4 + header.length);
  const buffer = new ArrayBuffer(start + end), bytes = new Uint8Array(buffer);
  new DataView(buffer).setUint32(0, header.length, true);
  bytes.set(header, 4);
  for (const [i, array] of arrays.entries()) bytes.set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength), start + layout[i][1]);
  return buffer;
}

const noExternal = (name: string): never => {
  throw new Error(`graph transfer: no external is named ${name}`);
};
const unnumbered = () => {};

/**
 * The graph packGraph packed into `buffer`, its typed arrays views of `buffer`, each external the object `external`
 * gives for its name.
 */
export function unpackGraph<T, E extends object = never>(buffer: PackedGraph<T, E>, { external = noExternal }: { readonly external?: (name: string) => E } = {}): T {
  const length = new DataView(buffer).getUint32(0, true), start = aligned(4 + length);
  // SAFETY: packGraph wrote this header, and the process that packed it runs this same code.
  const { arrays, shapes, graph } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))) as GraphHeader;
  const views = arrays.map(([name, at, count]) => new TYPED_ARRAYS[name](buffer, start + at, count));
  const numbered: GraphTransferValue<E>[] = [];
  /** An encoded object's value, made empty and handed to `made` (which numbers a shared one) before its fields fill it. */
  function decodeObject(encoded: Encoded[], made: (value: GraphTransferValue<E>) => void): GraphTransferValue<E> {
    const tag = encodedIndex(encoded, 0);
    if (tag >= SHAPES_FROM) {
      const keys = shapes[tag - SHAPES_FROM], record: { [field: string]: GraphTransferValue<E> } = {};
      made(record);
      for (const [i, key] of keys.entries()) record[key] = decode(encoded[i + 1]);
      return record;
    }
    switch (tag) {
      case TAG.list: {
        const list: GraphTransferValue<E>[] = [];
        made(list);
        for (let i = 1; i < encoded.length; i++) list.push(decode(encoded[i]));
        return list;
      }
      case TAG.map: {
        const map = new Map<GraphTransferValue<E>, GraphTransferValue<E>>();
        made(map);
        for (let i = 1; i < encoded.length; i += 2) map.set(decode(encoded[i]), decode(encoded[i + 1]));
        return map;
      }
      case TAG.set: {
        const set = new Set<GraphTransferValue<E>>();
        made(set);
        for (let i = 1; i < encoded.length; i++) set.add(decode(encoded[i]));
        return set;
      }
      case TAG.typed: {
        const view = views[encodedIndex(encoded, 1)];
        made(view);
        return view;
      }
      case TAG.external: {
        const value = external(String(encoded[1]));
        made(value);
        return value;
      }
      default:
        throw new Error(`graph transfer: tag ${tag} names no object`);
    }
  }
  function decode(encoded: Encoded): GraphTransferValue<E> {
    if (!isEncodedList(encoded)) return encoded;
    switch (encoded[0]) {
      case TAG.ref:
        return numbered[encodedIndex(encoded, 1)];
      case TAG.number:
        return encoded[1] === '-0' ? -0 : Number(encoded[1]);
      case TAG.undefined:
        return undefined;
      case TAG.shared: {
        const id = numbered.push(undefined) - 1, inner = encoded[1];
        if (!isEncodedList(inner)) throw new Error('graph transfer: a shared object holds no object');
        return decodeObject(inner, (value) => {
          numbered[id] = value;
        });
      }
      default:
        return decodeObject(encoded, unnumbered);
    }
  }
  // SAFETY: PackedGraph<T, E> names what packGraph packed into this buffer, and decoding gives back that graph.
  return decode(graph) as T;
}
