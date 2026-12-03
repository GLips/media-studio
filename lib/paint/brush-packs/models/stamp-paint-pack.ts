// stamp-paint-pack.ts: an imported pack as its manifest holds it, `brushes/<pack>/manifest.json`: each brush's source
// (a Procreate brush's settings, a Photoshop brush's preset) and where its images landed, never the normalized brush.
// A brush is read from its source when a kit resolves it (resolveStampPaintPackBrush), by the importer's pure
// normalizers, so a change to a normalizer or its reading reaches every pack without importing it again.
//
// `readStampPaintPack` is the one door a manifest comes in by: it parses the file whole, field by field, and returns
// the typed pack, and nothing past it casts a manifest.
//
// Profiles live beside the pack, a file a brush and key (engine/stamp-brush-profile-store.ts), never in a manifest
// (ProfiledStampPaintPack).

import { photoshopProbedRanges, photoshopUnprobedFields } from '#lib/paint/photoshop-brushes/models/photoshop-probed-ranges.ts';
import {
  normalizePhotoshopBrush, photoshopTipAssetKind, type PhotoshopBrushSource, type PhotoshopTipAsset,
} from '#lib/paint/photoshop-brushes/models/photoshop-brush.ts';
import { parsePhotoshopDescriptor, type PhotoshopDescriptor } from '#lib/paint/photoshop-brushes/models/photoshop-descriptor.ts';
import { photoshopPaintablePreset, readPhotoshopPreset, type PhotoshopPresetTip } from '#lib/paint/photoshop-brushes/models/photoshop-preset.ts';
import { normalizeProcreateBrush, type ProcreateBrushSource } from '#lib/paint/procreate-brushes/models/procreate-brush.ts';
import type {
  StampBrush, StampBrushAsset, StampBrushEdgeSample, StampBrushMeasuredProfile, StampBrushProfile, StampBrushProfileKey, StampBrushProfileProvenance,
  StampBrushProfileSample, StampBrushSupportNote, StampTipSupport,
} from '#lib/paint/brush/models/stamp-brush.ts';
import { STAMP_BRUSH_PROFILE_HEADINGS, stampBrushEvenEdge } from '#lib/paint/brush/models/stamp-brush-profile.ts';
import type { StampPaintColor } from '#lib/paint/materials/models/paint-material.ts';

/** Longest side of each stored image, in pixels: tips stamp at a few hundred, grains tile, papers span a frame. */
export const STAMP_PACK_TIP_MAX = 512, STAMP_PACK_GRAIN_MAX = 1024, STAMP_PACK_PAPER_MAX = 2560;

/**
 * The version of the imported assets this studio reads. An import writes it into each pack's manifest; when the
 * manifest's format changes this goes up, and the studio refuses a pack until it's imported again.
 */
export const STAMP_PAINT_ASSETS_VERSION = 8;

/** The file an import writes in each pack's folder, `brushes/<pack>/`, listing what it wrote there. */
export const STAMP_PAINT_PACK_MANIFEST = 'manifest.json';

/**
 * A brush's own preview from its source: the image (relative to the pack's folder), and whether it shows a stroke or,
 * for a brush its source previews that way, one stamp.
 */
export type StampPaintPackPreview = { image: string; shows: 'stroke' | 'stamp' };

/** A paper from the pack: a photograph of it, its tooth as a grain (dark is where pigment settles), its mean colour. */
export type StampPaintPackPaper = { image: string; grain: string; color: StampPaintColor };

/**
 * A Procreate brush's source: its settings and images, and its dual's (its Sub01); `dropped` is what the import itself
 * couldn't carry (a dual whose tip the pack lacks).
 */
export type ProcreatePackBrush = { main: ProcreateBrushSource; dual?: ProcreateBrushSource; dropped?: readonly StampBrushSupportNote[] };

/**
 * A Photoshop brush's source: its preset and images, and the file in the archive it came from, in its group. The
 * manifest stores the .abr's descriptor (`Preset`), which readStampPaintPack reads into the typed preset.
 */
export type PhotoshopPackBrush<Preset = PhotoshopBrushSource['preset']> = PhotoshopBrushSource<Preset> & { file: string; group?: string };

/**
 * A brush's profile as a measurement left it, with the key it was measured at: its footprint, or why its probes
 * couldn't read one, which is as much a result of that key and isn't measured again.
 */
export type StampPaintPackProfile = StampBrushMeasuredProfile | { kind: 'refused'; key: StampBrushProfileKey; why: string };

/**
 * A profile's file as the store holds it: the brush it's of, and its profile, a sample's edge as one offset where
 * every heading and side reads alike.
 */
export type StoredStampBrushProfile = { brush: string; key: StampBrushProfileKey } & (
  | { kind: 'measured'; provenance: StampBrushProfileProvenance; samples: readonly (Omit<StampBrushProfileSample, 'edge'> & { edge: number | StampBrushEdgeSample })[] }
  | { kind: 'refused'; why: string }
);

/**
 * `brushes/<pack>/manifest.json`, as the importer writes it. `files` lists every file it wrote (relative to the
 * pack's folder), which the bundle checks; `skipped` says why each archive brush wasn't imported. Previews, palettes
 * and papers come only from a Procreate pack.
 */
export type StampPaintPack = {
  version: typeof STAMP_PAINT_ASSETS_VERSION;
  files: readonly string[];
  source: { archive: string; sha256: string };
  skipped: Readonly<Record<string, readonly StampBrushSupportNote[]>>;
  previews: Readonly<Record<string, StampPaintPackPreview>>;
  palettes: Readonly<Record<string, readonly StampPaintColor[]>>;
  papers: Readonly<Record<string, StampPaintPackPaper>>;
} & (
  | { app: 'procreate'; brushes: Readonly<Record<string, ProcreatePackBrush>> }
  | { app: 'photoshop'; brushes: Readonly<Record<string, PhotoshopPackBrush>> }
);

/**
 * A manifest as its file holds it, which readStampPaintPack reads: a Photoshop brush's preset as the .abr's
 * descriptor.
 */
export type StoredStampPaintPack = Omit<StampPaintPack, 'app' | 'brushes'> & (
  | { app: 'procreate'; brushes: Readonly<Record<string, ProcreatePackBrush>> }
  | { app: 'photoshop'; brushes: Readonly<Record<string, PhotoshopPackBrush<PhotoshopDescriptor>>> }
);

// -- Parsing: each reader takes JSON as parsed and the path it sits at, and throws naming the first thing that's wrong --

const fail = (problem: string): never => {
  throw new Error(problem);
};
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const record = (value: unknown, at: string) => (isRecord(value) ? value : fail(`${at} isn't an object`));
const text = (value: unknown, at: string) => (typeof value === 'string' ? value : fail(`${at} isn't a string`));
const count = (value: unknown, at: string) => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fail(`${at} isn't a whole number above 0`));
const list = <T>(value: unknown, at: string, item: (v: unknown, at: string) => T): T[] =>
  Array.isArray(value) ? value.map((v, i) => item(v, `${at}[${i}]`)) : fail(`${at} isn't a list`);
const entries = <T>(value: unknown, at: string, item: (v: unknown, at: string) => T): Record<string, T> =>
  Object.fromEntries(Object.entries(record(value, at)).map(([name, v]) => [name, item(v, `${at}.${name}`)]));
const oneOf = <const T extends string>(value: unknown, at: string, options: readonly T[]): T =>
  options.find((option) => option === value) ?? fail(`${at} is ${JSON.stringify(value)}, not one of ${options.join(', ')}`);

const isColor = (value: string): value is StampPaintColor => /^#[0-9a-f]{6}$/i.test(value);
const color = (value: unknown, at: string): StampPaintColor => {
  const hex = text(value, at);
  return isColor(hex) ? hex : fail(`${at} isn't a #rrggbb colour`);
};
/**
 * An image a manifest lists. It sits in `kit`, the kit whose folder holds the manifest, whatever kit name the manifest
 * stored beside it: an import writes one, but a pack only ever names images of its own kit.
 */
const asset = (value: unknown, at: string, kit: string): StampBrushAsset => {
  const a = record(value, at);
  return { kit, pack: text(a.pack, `${at}.pack`), file: text(a.file, `${at}.file`) };
};
const note = (value: unknown, at: string): StampBrushSupportNote => {
  const n = record(value, at);
  return { level: oneOf(n.level, `${at}.level`, ['approximated', 'unsupported', 'inapplicable', 'unprobed']), setting: text(n.setting, `${at}.setting`), detail: text(n.detail, `${at}.detail`) };
};
const notes = (value: unknown, at: string) => list(value, at, note);
const preview = (value: unknown, at: string): StampPaintPackPreview => {
  const p = record(value, at);
  return { image: text(p.image, `${at}.image`), shows: oneOf(p.shows, `${at}.shows`, ['stroke', 'stamp']) };
};
const paper = (value: unknown, at: string): StampPaintPackPaper => {
  const p = record(value, at);
  return { image: text(p.image, `${at}.image`), grain: text(p.grain, `${at}.grain`), color: color(p.color, `${at}.color`) };
};

// The profile's readers take the object a field sits in, keyed by the fields they read, so only the shared readers
// above take a bare value.
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const finiteAt = <F extends string>(r: Readonly<Partial<Record<F, unknown>>>, field: F, at: string) => {
  const value = r[field];
  return isFiniteNumber(value) ? value : fail(`${at}.${field} isn't a number`);
};
const finitesAt = <F extends string>(r: Readonly<Partial<Record<F, unknown>>>, field: F, at: string) => list(r[field], `${at}.${field}`, (v, where) => (isFiniteNumber(v) ? v : fail(`${where} isn't a number`)));
const headingsAt = <F extends string>(r: Readonly<Partial<Record<F, unknown>>>, field: F, at: string) => {
  const read = finitesAt(r, field, at);
  return read.length === STAMP_BRUSH_PROFILE_HEADINGS ? read : fail(`${at}.${field} holds ${read.length} headings, not ${STAMP_BRUSH_PROFILE_HEADINGS}`);
};
/** An edge as a profile reads it, each side by heading, from the one offset a manifest keeps where they're alike. */
const edgeAt = <F extends string>(r: Readonly<Partial<Record<F, unknown>>>, field: F, at: string): StampBrushEdgeSample => {
  const value = r[field];
  if (isFiniteNumber(value)) return stampBrushEvenEdge(value);
  const e = record(value, `${at}.${field}`);
  return { left: headingsAt(e, 'left', `${at}.${field}`), right: headingsAt(e, 'right', `${at}.${field}`) };
};
const tipSupportAt = <F extends string>(r: Readonly<Partial<Record<F, unknown>>>, field: F, at: string): StampTipSupport => {
  const t = record(r[field], `${at}.${field}`), where = `${at}.${field}`, reach = finitesAt(t, 'reach', where);
  if (!reach.length) fail(`${where}.reach holds no levels`);
  return { width: finiteAt(t, 'width', where), height: finiteAt(t, 'height', where), span: finiteAt(t, 'span', where), roundness: finiteAt(t, 'roundness', where), reach };
};
const profileSample = (s: Readonly<Partial<Record<'diameter' | 'edge' | 'edgeNoise' | 'support', unknown>>>, at: string): StampBrushProfileSample => {
  const support = record(s.support, `${at}.support`);
  return {
    diameter: finiteAt(s, 'diameter', at), edge: edgeAt(s, 'edge', at), edgeNoise: finiteAt(s, 'edgeNoise', at),
    support: { main: tipSupportAt(support, 'main', `${at}.support`), dual: support.dual === null ? null : tipSupportAt(support, 'dual', `${at}.support`) },
  };
};
/**
 * `json`, a profile's file (StoredStampBrushProfile), checked and typed: the brush it's of, and its profile. Throws
 * naming the first thing that's wrong, `at` what the file is to its reader.
 */
export function readStoredStampBrushProfile(json: string, at: string): { brush: string; profile: StampPaintPackProfile } {
  const p = record(JSON.parse(json), at), k = record(p.key, `${at}.key`), brush = text(p.brush, `${at}.brush`);
  const key = { protocol: count(k.protocol, `${at}.key.protocol`), settings: text(k.settings, `${at}.key.settings`), assets: text(k.assets, `${at}.key.assets`), medium: text(k.medium, `${at}.key.medium`) };
  const kind = oneOf(p.kind, `${at}.kind`, ['measured', 'refused']);
  if (kind === 'refused') return { brush, profile: { kind, key, why: text(p.why, `${at}.why`) } };
  const v = record(p.provenance, `${at}.provenance`);
  const provenance = {
    adapter: text(v.adapter, `${at}.provenance.adapter`), browser: text(v.browser, `${at}.provenance.browser`), renderer: text(v.renderer, `${at}.provenance.renderer`),
    seeds: list(v.seeds, `${at}.provenance.seeds`, text), measuredAt: text(v.measuredAt, `${at}.provenance.measuredAt`),
  };
  const samples = list(p.samples, `${at}.samples`, (sample, where) => profileSample(record(sample, where), where));
  if (!samples.length || samples.some((sample, i) => i > 0 && sample.diameter <= samples[i - 1].diameter)) fail(`${at}.samples aren't diameters rising from at least one`);
  return { brush, profile: { kind, key, provenance, samples } };
}

/**
 * The profile `stored` holds: a profile's file as a bundle carries it, which Node read whole
 * (readStoredStampBrushProfile) as it found it, each edge of one offset read back by heading and side.
 */
export function stampBrushProfileFromStored({ brush: _brush, ...stored }: StoredStampBrushProfile): StampPaintPackProfile {
  if (stored.kind === 'refused') return stored;
  return { ...stored, samples: stored.samples.map((sample) => ({ ...sample, edge: isFiniteNumber(sample.edge) ? stampBrushEvenEdge(sample.edge) : sample.edge })) };
}

/** `edge` as a profile's file stores it: one offset where every heading and side reads alike. */
const storedEdge = ({ left, right }: StampBrushEdgeSample) => ([...left, ...right].every((v) => v === left[0]) ? left[0] : { left, right });

/** `brush`'s `profile` as its file stores it (StoredStampBrushProfile). */
export function storedStampBrushProfile(brush: string, profile: StampPaintPackProfile): StoredStampBrushProfile {
  if (profile.kind === 'refused') return { brush, ...profile };
  return { brush, ...profile, samples: profile.samples.map((sample) => Object.assign({}, sample, { edge: storedEdge(sample.edge) })) };
}

function procreateSource(value: unknown, at: string, kit: string): ProcreateBrushSource {
  const s = record(value, at);
  return { settings: record(s.settings, `${at}.settings`), tip: asset(s.tip, `${at}.tip`, kit), ...(s.grain !== undefined && { grain: asset(s.grain, `${at}.grain`, kit) }) };
}

function procreateBrush(value: unknown, at: string, kit: string): ProcreatePackBrush {
  const b = record(value, at);
  return {
    main: procreateSource(b.main, `${at}.main`, kit),
    ...(b.dual !== undefined && { dual: procreateSource(b.dual, `${at}.dual`, kit) }),
    ...(b.dropped !== undefined && { dropped: notes(b.dropped, `${at}.dropped`) }),
  };
}

/** A tip's asset, which must be the kind its preset tip lands as (photoshopTipAssetKind). A bristle tip has no image. */
function tipAsset(value: unknown, at: string, tip: PhotoshopPresetTip, kit: string): PhotoshopTipAsset {
  const a = record(value, at);
  const kind = oneOf(a.kind, `${at}.kind`, tip.kind === 'unsupported' ? [] : [photoshopTipAssetKind(tip)]);
  if (kind === 'bristle') return { kind };
  const image = asset(a.image, `${at}.image`, kit);
  if (kind === 'round') return { kind, image };
  if (kind === 'erodible') return { kind, image, contact: asset(a.contact, `${at}.contact`, kit), heightMap: asset(a.heightMap, `${at}.heightMap`, kit) };
  const sample = record(a.sample, `${at}.sample`);
  return { kind, image, sample: { width: count(sample.width, `${at}.sample.width`), height: count(sample.height, `${at}.sample.height`) } };
}

function photoshopBrush(value: unknown, at: string, kit: string): PhotoshopPackBrush {
  const s = record(value, at);
  // What the descriptor lacks, the typed preset reads as Photoshop's default.
  const read = readPhotoshopPreset(parsePhotoshopDescriptor(s.preset, `${at}.preset`));
  const preset = photoshopPaintablePreset(read) ?? fail(`${at}.preset's tip is a ${read.tip.kind === 'unsupported' ? read.tip.classId : read.tip.kind}, which the importer skips`);
  const pattern = s.pattern === undefined ? undefined : record(s.pattern, `${at}.pattern`);
  const dualTip = read.dual?.tip;
  if (s.dualTip !== undefined && !dualTip) fail(`${at}.dualTip belongs to no dual`);
  return {
    preset,
    tip: tipAsset(s.tip, `${at}.tip`, preset.tip, kit),
    ...(s.dualTip !== undefined && dualTip && { dualTip: tipAsset(s.dualTip, `${at}.dualTip`, dualTip, kit) }),
    ...(pattern && { pattern: { image: asset(pattern.image, `${at}.pattern.image`, kit), width: count(pattern.width, `${at}.pattern.width`) } }),
    file: text(s.file, `${at}.file`),
    ...(s.group !== undefined && { group: text(s.group, `${at}.group`) }),
  };
}

/**
 * `value`, a pack's manifest as JSON parsed it, read from `kit`'s folder, checked and typed. Throws naming what's
 * wrong: a manifest from another version of the studio (`imported as version …`), or one whose shape isn't a pack's.
 */
export function readStampPaintPack(value: unknown, kit: string): StampPaintPack {
  const m = record(value, 'the manifest');
  if (m.version !== STAMP_PAINT_ASSETS_VERSION) throw new Error(`imported as version ${String(m.version)}, and the studio reads version ${STAMP_PAINT_ASSETS_VERSION}`);
  const source = record(m.source, 'source');
  const common = {
    version: STAMP_PAINT_ASSETS_VERSION,
    files: list(m.files, 'files', text),
    source: { archive: text(source.archive, 'source.archive'), sha256: text(source.sha256, 'source.sha256') },
    skipped: entries(m.skipped, 'skipped', notes),
    previews: entries(m.previews, 'previews', preview),
    palettes: entries(m.palettes, 'palettes', (colors, at) => list(colors, at, color)),
    papers: entries(m.papers, 'papers', paper),
  } as const;
  const app = oneOf(m.app, 'app', ['procreate', 'photoshop']);
  if (app === 'procreate') return { ...common, app, brushes: entries(m.brushes, 'brushes', (brush, at) => procreateBrush(brush, at, kit)) };
  return { ...common, app, brushes: entries(m.brushes, 'brushes', (brush, at) => photoshopBrush(brush, at, kit)) };
}

/**
 * A pack as a kit paints from it: where it is (its kit's `brushes/<pack>/`), its manifest, and the profile stored
 * for each brush at its key now (stampBrushProfileKey: its settings and images, the protocol, its kit's paper and
 * paint), by brush name; a brush with none stored there is left out.
 */
export type ProfiledStampPaintPack = { kit: string; pack: string; manifest: StampPaintPack; profiles: Readonly<Record<string, StampPaintPackProfile>> };

/** `name`'s profile as `pack` found it at its key now; refused, naming the command that measures it, when none is stored. */
function stampPackBrushProfile({ kit, pack, profiles }: ProfiledStampPaintPack, name: string): StampBrushProfile {
  const stored = profiles[name];
  if (!stored) return { kind: 'refused', why: `none is measured for it as it is now, on ${kit}'s paper and paint; measure it: studio brushes import --kit ${kit} --pack ${pack}` };
  return stored.kind === 'refused' ? { kind: 'refused', why: stored.why } : stored;
}

/**
 * `name` read from `pack`'s source into a StampBrush, its profile with it (stampPackBrushProfile), and what didn't
 * carry over; nothing when the pack lacks it.
 */
export function resolveStampPaintPackBrush(pack: ProfiledStampPaintPack, name: string): { brush: StampBrush; support: StampBrushSupportNote[] } | undefined {
  const read = readStampPaintPackBrushSource(pack.manifest, name);
  return read && { ...read, brush: { ...read.brush, profile: stampPackBrushProfile(pack, name) } };
}

/** `name` read from its source alone, as its profile is measured from; nothing when the pack lacks it. */
export function readStampPaintPackBrushSource(pack: StampPaintPack, name: string): { brush: StampBrush; support: StampBrushSupportNote[] } | undefined {
  if (pack.app === 'procreate') {
    const source = pack.brushes[name];
    if (!source) return undefined;
    const read = normalizeProcreateBrush(name, source.main, source.dual);
    return { brush: read.brush, support: [...read.support, ...(source.dropped ?? [])] };
  }
  const source = pack.brushes[name];
  return source && normalizePhotoshopBrush(name, source);
}

/** Every brush of `pack` read from its source, by name, with what didn't carry over. */
function resolveEveryStampPaintPackBrush(pack: StampPaintPack): [string, { brush: StampBrush; support: StampBrushSupportNote[] }][] {
  if (pack.app === 'procreate') {
    return Object.entries(pack.brushes).map(([name, source]) => {
      const read = normalizeProcreateBrush(name, source.main, source.dual);
      return [name, { brush: read.brush, support: [...read.support, ...(source.dropped ?? [])] }];
    });
  }
  const probed = photoshopProbedRanges();
  return Object.entries(pack.brushes).map(([name, source]) => {
    const read = normalizePhotoshopBrush(name, source);
    const unprobed = photoshopUnprobedFields(source.preset, probed).map(({ path, value, probed: range }): StampBrushSupportNote => ({ level: 'unprobed', setting: path, detail: `${value}, where the probes gave ${range}` }));
    return [name, { brush: read.brush, support: [...read.support, ...unprobed] }];
  });
}

/** Each pack's archive sha256 by its folder: what fixes its images' bytes (stampBrushProbeMediumKey). */
export const stampPaintPackArchives = (packs: Readonly<Record<string, StampPaintPack>>): Record<string, string> =>
  Object.fromEntries(Object.entries(packs).map(([pack, { source }]) => [pack, source.sha256]));

/** Every brush of `pack` read from its source alone, by name, unmeasured: for a reader of its settings, not its profile. */
export const readStampPaintPackBrushSources = (pack: StampPaintPack): Record<string, StampBrush> =>
  Object.fromEntries(resolveEveryStampPaintPackBrush(pack).map(([name, { brush }]) => [name, brush]));

/** Every brush of `pack`, read from its source, by name, each with its profile as resolveStampPaintPackBrush gives it. */
export const resolveStampPaintPackBrushes = (pack: ProfiledStampPaintPack): Record<string, StampBrush> =>
  Object.fromEntries(resolveEveryStampPaintPackBrush(pack.manifest).map(([name, { brush }]) => [name, { ...brush, profile: stampPackBrushProfile(pack, name) }]));

/**
 * What didn't carry over, brush by brush: the normalizer's notes, a Photoshop brush's settings past what the probes
 * covered, and why each skipped brush wasn't imported.
 */
export function stampPaintPackSupport(pack: StampPaintPack): Record<string, StampBrushSupportNote[]> {
  const read = Object.fromEntries(resolveEveryStampPaintPackBrush(pack).map(([name, { support }]) => [name, support]));
  return { ...read, ...Object.fromEntries(Object.entries(pack.skipped).map(([name, skipNotes]) => [name, [...skipNotes]])) };
}

/**
 * The diameter, in pixels, a brush's source presets it at; none for a source whose brushes have no size of their own
 * (Procreate's are sized by the canvas). The sheet paints a brush without a preview or reference at it.
 */
export function stampPaintPackDiameter(pack: StampPaintPack, name: string): number | undefined {
  return pack.app === 'photoshop' && pack.brushes[name] ? pack.brushes[name].preset.tip.geometry.diameter : undefined;
}
