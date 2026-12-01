// stamp-canonical.ts: a value's canonical reading, as JSON text (a gate's inputs, a program's head) and as a 128-bit hash
// of canonical words (an entry's digest, which state keys chain: stamp-sheet-state-key.ts), alike in Node and the browser.
//
// Canonical JSON: object keys sorted, numbers as JS prints them, undefined and functions left out, typed arrays, Sets
// and Maps as arrays. A function is dropped, so what it decides enters a key as what it made: an entry's datum holds
// its compiled marks (a hand's curve is in the stamps it placed). That's megabytes for a flood, so its digest hashes
// the same reading as words, a long list as its own digest, and marks placed from function-free inputs as those
// inputs' (registerStampCanonical).

import { createMurmur128, type Murmur128 } from '#lib/platform/hash/models/murmur128.ts';
import { createKeptByBytes } from './stamp-kept-memo.ts';

/** What a key may read: a document's data, a compiled deposit's, typed arrays and collections of them. */
export type StampCanonicalDatum =
  | string | number | boolean | null | undefined
  | ((...args: never[]) => StampCanonicalDatum)
  | Float32Array | Uint32Array | Uint8Array
  | readonly StampCanonicalDatum[]
  | ReadonlySet<StampCanonicalDatum>
  | ReadonlyMap<StampCanonicalDatum, StampCanonicalDatum>
  | { readonly [field: string]: StampCanonicalDatum };

/** `value`'s canonical JSON, a piece at a time, to `write`. Shared objects are written at each place they're met. */
function writeStampCanonical(value: StampCanonicalDatum, write: (piece: string) => void): void {
  if (value === null || value === undefined || typeof value === 'function') {
    write('null');
  } else if (typeof value === 'number') {
    write(Number.isFinite(value) ? JSON.stringify(value) : JSON.stringify(String(value)));
  } else if (typeof value === 'string' || typeof value === 'boolean') {
    write(JSON.stringify(value));
  } else if (ArrayBuffer.isView(value) || Array.isArray(value)) {
    write('[');
    // SAFETY: a view StampCanonicalDatum admits is a typed array of numbers, read by index like a list.
    const list = value as ArrayLike<StampCanonicalDatum>;
    for (let i = 0; i < list.length; i++) {
      if (i) write(',');
      writeStampCanonical(list[i], write);
    }
    write(']');
  } else if (value instanceof Set || value instanceof Map) {
    writeStampCanonical([...value], write);
  } else {
    // SAFETY: every other kind StampCanonicalDatum admits has been written above.
    const record = value as { readonly [field: string]: StampCanonicalDatum };
    let first = true;
    write('{');
    for (const key of Object.keys(record).toSorted()) {
      const field = record[key];
      if (field === undefined || typeof field === 'function') continue;
      write(first ? `${JSON.stringify(key)}:` : `,${JSON.stringify(key)}:`);
      first = false;
      writeStampCanonical(field, write);
    }
    write('}');
  }
}

/** A list a datum may be: a list of data, or a typed array. */
type StampCanonicalList = readonly StampCanonicalDatum[] | Float32Array | Uint32Array | Uint8Array;

/** What may be registered (registerStampCanonical): a list, or a record (a placement's marks). */
export type StampCanonicalRegistered = readonly StampCanonicalDatum[] | { readonly [field: string]: StampCanonicalDatum };

/** What opens each value in the canonical words, in a word's low byte. */
const CANONICAL_TAG = { null: 0, false: 1, true: 2, float: 3, small: 4, string: 5, list: 6, shape: 7, shaped: 8, int: 9, digested: 10, placed: 11, inputs: 12 } as const;

/** The largest whole number written in a word beside its tag. */
const CANONICAL_SMALL_MAX = 2 ** 23 - 1;

/** A record's fields as written: sorted, and `names`, naming the set. */
type StampCanonicalFields = { readonly names: string; readonly keys: readonly string[] };

/** The most key orders the field caches keep. */
const CANONICAL_SHAPES_KEPT = 4096;

/** Each set of field names' fields, by the names sorted. */
const canonicalFieldsBySorted = new Map<string, StampCanonicalFields>();

/** The fields named `sorted`, in order. */
function stampCanonicalSortedFields(sorted: readonly string[]): StampCanonicalFields {
  const names = JSON.stringify(sorted);
  let fields = canonicalFieldsBySorted.get(names);
  if (!fields) canonicalFieldsBySorted.set(names, (fields = { names, keys: sorted }));
  return fields;
}

/**
 * Records' fields by their keys in the order met: a mark list is thousands of records alike, and sorting each one's
 * keys afresh would cost more than the hashing.
 */
const canonicalFieldsByKeys = new Map<string, StampCanonicalFields>();

/** The keys last looked up and their fields: a mark list's records come one after another alike, a stamp's tint between. */
const lastFields: { keys: readonly string[]; fields: StampCanonicalFields }[] = [];

function stampCanonicalFields(keys: readonly string[]): StampCanonicalFields {
  for (const last of lastFields) if (last.keys.length === keys.length && last.keys.every((key, i) => key === keys[i])) return last.fields;
  const fields = stampCanonicalFieldsMet(keys);
  lastFields.unshift({ keys, fields });
  lastFields.length = Math.min(lastFields.length, 4);
  return fields;
}

function stampCanonicalFieldsMet(keys: readonly string[]): StampCanonicalFields {
  const met = JSON.stringify(keys);
  let fields = canonicalFieldsByKeys.get(met);
  if (!fields) {
    // Records keyed by their data (a document's pigments by id) make a shape each: past the cap, start again.
    if (canonicalFieldsByKeys.size >= CANONICAL_SHAPES_KEPT) {
      canonicalFieldsByKeys.clear();
      canonicalFieldsBySorted.clear();
    }
    canonicalFieldsByKeys.set(met, (fields = stampCanonicalSortedFields(keys.toSorted())));
  }
  return fields;
}

/**
 * A list this long or longer enters a digest as its own digest: a mark list is hashed once, and a value holding it
 * again (the same painting at another key drawing, its colours changed) reads its four words.
 */
const CANONICAL_LIST_DIGESTED = 64;

/**
 * How a registered value is known. By `inputs`: a key placing it alike in any page and render (a placement's, with no
 * function in it), and which `part` of what it places, its digest theirs, so its marks are never read. By `content`:
 * hashed once, in this page, and under `name` another list of equal content isn't hashed again.
 */
export type StampCanonicalListIdentity = { readonly inputs: string; readonly part: string } | { readonly content: string | null };

const identityText = (identity: StampCanonicalListIdentity) => ('inputs' in identity ? `inputs ${identity.part}\n${identity.inputs}` : `content ${identity.content ?? 'nameless'}`);

/** The last inputs hashed and their digest: a placement's parts are read one after another, and share its inputs. */
let lastInputs: { readonly text: string; readonly digest: string } | null = null;

/** `inputs`' digest: a placement's key runs to kilobytes, and hashing it is much of a compile's digesting. */
function stampCanonicalInputsDigest(inputs: string): string {
  if (lastInputs?.text !== inputs) {
    const hash = createMurmur128();
    hash.word(CANONICAL_TAG.inputs);
    hash.text(inputs);
    lastInputs = { text: inputs, digest: hash.hex() };
  }
  return lastInputs.digest;
}

/**
 * Registered values (registerStampCanonical's): each one's identity, and its digest once read. Only a registered
 * value's digest is remembered by identity: a frozen list may hold something that isn't.
 */
const registered = new WeakMap<StampCanonicalRegistered | StampCanonicalList, { readonly identity: StampCanonicalListIdentity; digest?: string }>();

/** The digests of lists registered by content under a name, the least recently read given up first. */
const digestsByName = createKeptByBytes<string, string>(32 * 2 ** 20);

/**
 * Registers `list`, which never changes through any value it holds (a placement's marks), so its digest is
 * remembered, known by `identity`, and it enters any digest as that digest, whatever its length. A value is registered
 * under one identity.
 */
export function registerStampCanonical(list: StampCanonicalRegistered, identity: StampCanonicalListIdentity): void {
  const known = registered.get(list);
  if (known && identityText(known.identity) !== identityText(identity)) {
    throw new Error(`stamp canonical: a list registered as ${identityText(known.identity)} registered again as ${identityText(identity)}`);
  }
  if (!known) registered.set(list, { identity });
}

/**
 * Registers `joined`, `parts` laid end to end and frozen as they are: by its parts' inputs when each is known by them,
 * so a join made afresh at each compile is never read; else by its content, unnamed.
 */
export function registerStampCanonicalJoin(joined: StampCanonicalRegistered, parts: readonly StampCanonicalRegistered[]): void {
  const inputs = parts.map((part) => {
    const identity = registered.get(part)?.identity;
    return identity && 'inputs' in identity ? identityText(identity) : null;
  });
  registerStampCanonical(joined, inputs.every((each) => each !== null) ? { inputs: JSON.stringify(inputs), part: 'joined' } : { content: null });
}

/**
 * Digests of lists not registered, remembered by identity for as long as nothing they hold may change: one compile,
 * whose entries share clip outlines by the thousand. Its holder drops it before any value it read is written again.
 */
export type StampCanonicalScope = WeakMap<object, string>;

/** A scope remembering list digests by identity (StampCanonicalScope's). */
export const createStampCanonicalScope = (): StampCanonicalScope => new WeakMap();

/** `list`'s digest: its inputs' when registered by them, else its canonical words hashed, remembered as registered or in `scope`. */
function stampCanonicalListDigest(list: StampCanonicalList | StampCanonicalRegistered, scope: StampCanonicalScope | null): string {
  const entry = registered.get(list);
  if (entry?.digest) return entry.digest;
  if (!entry) {
    const seen = scope?.get(list);
    if (seen !== undefined) return seen;
  }
  const identity = entry?.identity, name = identity && 'content' in identity ? identity.content : null;
  let digest = name ? digestsByName.get(name) : undefined;
  if (digest === undefined) {
    const hash = createMurmur128();
    if (identity && 'inputs' in identity) {
      // Tagged apart from any canonical reading, so no list's content hashes as another's inputs.
      hash.word(CANONICAL_TAG.placed);
      putStampCanonicalDigest(hash, stampCanonicalInputsDigest(identity.inputs));
      hash.text(identity.part);
    } else {
      hashStampCanonical(list, hash, scope, true);
    }
    digest = hash.hex();
    if (name) digestsByName.set(name, digest, 2 * name.length + 256);
  }
  if (entry) entry.digest = digest;
  else scope?.set(list, digest);
  return digest;
}

/** A digest's 32 hex digits as four words, after its tag. */
function putStampCanonicalDigest(hash: Murmur128, digest: string) {
  hash.word(CANONICAL_TAG.digested);
  for (let i = 0; i < 32; i += 8) hash.word(Number.parseInt(digest.slice(i, i + 8), 16) | 0);
}

/**
 * `root`'s canonical words, to `hash`: canonical JSON's reading, a finite number by its value (-0 as 0), so equal
 * canonical JSON means equal words. A record names its fields the first time its shape is met, then gives its
 * number. A long list is its digest, but `root` when `listInline`.
 */
function hashStampCanonical(root: StampCanonicalDatum, hash: Murmur128, scope: StampCanonicalScope | null, listInline = false): void {
  // The shapes met, numbered in the order met. By name: the caches may start again, making a shape met a new object.
  const shapesMet = new Map<string, number>(), shapesMetByObject = new Map<StampCanonicalFields, number>();
  const put = (value: StampCanonicalDatum): void => {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        // As canonical JSON writes it: the string it prints as.
        hash.word(CANONICAL_TAG.string);
        hash.text(String(value));
      } else if (Number.isInteger(value) && value >= 0 && value <= CANONICAL_SMALL_MAX) {
        // Most of a stamp's fields are small whole numbers: one word, not three.
        hash.word(CANONICAL_TAG.small | (value << 8));
      } else if (Number.isInteger(value) && value >= -(2 ** 31) && value < 2 ** 31) {
        hash.word(CANONICAL_TAG.int);
        hash.word(value);
      } else {
        hash.word(CANONICAL_TAG.float);
        hash.float64(value);
      }
    } else if (value === null || value === undefined || typeof value === 'function') {
      hash.word(CANONICAL_TAG.null);
    } else if (typeof value === 'boolean') {
      hash.word(value ? CANONICAL_TAG.true : CANONICAL_TAG.false);
    } else if (typeof value === 'string') {
      hash.word(CANONICAL_TAG.string);
      hash.text(value);
    } else if (ArrayBuffer.isView(value) || Array.isArray(value)) {
      // SAFETY: a view StampCanonicalDatum admits is a typed array of numbers, read by index like a list.
      const list = value as ArrayLike<StampCanonicalDatum>;
      if (list.length >= CANONICAL_LIST_DIGESTED && !(listInline && value === root)) {
        // SAFETY: as `list`, a view StampCanonicalDatum admits is a typed array.
        putStampCanonicalDigest(hash, stampCanonicalListDigest(value as StampCanonicalList, scope));
        return;
      }
      hash.word(CANONICAL_TAG.list);
      hash.word(list.length);
      for (let i = 0; i < list.length; i++) put(list[i]);
    } else if (value instanceof Set || value instanceof Map) {
      put([...value]);
    } else {
      // SAFETY: every other kind StampCanonicalDatum admits has been written above.
      const record = value as { readonly [field: string]: StampCanonicalDatum };
      if (!(listInline && record === root) && registered.has(record)) {
        putStampCanonicalDigest(hash, stampCanonicalListDigest(record, scope));
        return;
      }
      const all = stampCanonicalFields(Object.keys(record));
      let shape = all;
      for (const key of all.keys) {
        const field = record[key];
        if (field === undefined || typeof field === 'function') {
          shape = stampCanonicalSortedFields(all.keys.filter((each) => record[each] !== undefined && typeof record[each] !== 'function'));
          break;
        }
      }
      let seen = shapesMetByObject.get(shape);
      if (seen === undefined) {
        seen = shapesMet.get(shape.names);
        if (seen !== undefined) shapesMetByObject.set(shape, seen);
      }
      if (seen === undefined) {
        hash.word(CANONICAL_TAG.shape);
        hash.word(shape.keys.length);
        for (const key of shape.keys) hash.text(key);
        shapesMetByObject.set(shape, shapesMet.size);
        shapesMet.set(shape.names, shapesMet.size);
      } else {
        hash.word(CANONICAL_TAG.shaped);
        hash.word(seen);
      }
      for (const key of shape.keys) put(record[key]);
    }
  };
  put(root);
}

/** `value` as canonical JSON. */
export function stampCanonicalJson(value: StampCanonicalDatum): string {
  const pieces: string[] = [];
  writeStampCanonical(value, (piece) => pieces.push(piece));
  return pieces.join('');
}

/**
 * The 128-bit hash of `value`'s canonical words (hashStampCanonical's), as hex: hashed as they're written, never held
 * whole. Lists not registered are remembered by identity in `scope`, while its holder keeps them unchanged.
 */
export function stampCanonicalDigest(value: StampCanonicalDatum, { scope }: { readonly scope?: StampCanonicalScope } = {}): string {
  const hash = createMurmur128();
  hashStampCanonical(value, hash, scope ?? null);
  return hash.hex();
}
