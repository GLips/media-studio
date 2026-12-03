// paint-kit.ts: what a private paint kit is. A kit lives in work/paint-kits/<name>/ and nowhere else
// (the paint skill's kits): paint-kit.ts (a PaintKit, typed here), <name>.md on painting in it, and brushes/, the
// packs it paints with, imported on each machine from that machine's own bought copy and never tracked.
//
// Negative space: a kit sets no per-brush defaults (diameter, opacity, material). A recipe states them on each
// deposit until a kit shows which ones repeat.

import { stampBrushImages, type StampBrush, type StampBrushAsset, type StampBrushMedia } from '#lib/paint/brush/models/stamp-brush.ts';
import type { PaintMedium } from '#lib/paint/materials/models/paint-medium.ts';
import type { PaintPigmentAppearance } from '#lib/paint/materials/models/paint-pigment.ts';
import type { StampPaintPaper } from '#lib/paint/painting/models/stamp-paint-recipe-types.ts';
import type { StampPaintColor } from '#lib/paint/materials/models/paint-material.ts';
import type { StampPaintMixing, StampPigmentMixing } from '#lib/paint/painting/models/stamp-pigment-paint.ts';
import {
  readStampPaintPack, resolveStampPaintPackBrush, stampBrushProfileFromStored, stampPaintPackArchives, type ProfiledStampPaintPack, type StampPaintPack,
  type StoredStampBrushProfile,
} from '#lib/paint/brush-packs/models/stamp-paint-pack.ts';
import { stampBrushProbeMediumKey, stampBrushProbePaint, type StampBrushProbeMedium } from '#lib/paint/brush-packs/models/stamp-brush-profile-probes.ts';

/** A kit's paint-kit.ts: `export default { … } satisfies PaintKit`. */
export type PaintKit = {
  /**
   * The packs its brushes come from, by their folder in brushes/. `source` says where the pack was bought, so a
   * machine that lacks its assets knows where to get it; `media` whether its brushes are wet or dry, which Photoshop's don't say.
   */
  packs: Readonly<Record<string, { source: string; media: StampBrushMedia }>>;
  /**
   * The brushes it paints with, by the kit's own names for them (`wash`, `blotch`), each a brush in one of its packs,
   * of its pack's media unless it states its own (a dry brush in a watercolour pack).
   */
  brushes: Readonly<Record<string, { pack: string; brush: string; media?: StampBrushMedia } & Pick<StampBrush, 'colorVariation' | 'handling'>>>;
  /** Named colours, `#rrggbb`. */
  palette: Readonly<Record<string, StampPaintColor>>;
  /**
   * What it paints on: the paper's colour, or a photograph of it (`image`, laid under the painting in its place); and,
   * for tooth every deposit shows, a grain fixed to the canvas. Both are images in one of its packs; `scale` is the
   * grain's width over the painting's and `depth` (0..1) how strongly it cuts into paint.
   */
  paper: {
    color: StampPaintColor;
    image?: Omit<StampBrushAsset, 'kit'>;
    grain?: { image: Omit<StampBrushAsset, 'kit'>; scale: number; depth: number };
  };
  /**
   * Whether it paints in pigment, mixed and dried with Kubelka–Munk, rather than flat colour blended as Photoshop
   * blends it: the `medium` it paints in, and the pigments its paintings mix by name, each keyed by its id.
   */
  paint?: { medium: PaintMedium; pigments: Readonly<Record<string, PaintPigmentAppearance>> };
};

/**
 * One kit as a bundle serves it (`@paint-kits`): its paint-kit.ts, its packs' manifests as JSON (unread until
 * readStampPaintPack), the profiles found for the brushes it names at their keys now, and a URL for each image it
 * paints with.
 */
export type BundledPaintKit = {
  kit: PaintKit;
  manifests: Readonly<Record<string, unknown>>;
  /** By pack, then brush name, each a profile's file as Node read it whole; a brush with none stored is left out. */
  profiles: Readonly<Record<string, Readonly<Record<string, StoredStampBrushProfile>>>>;
  /** By `<pack>/<file>`. */
  images: Readonly<Record<string, string>>;
};
export type BundledPaintKits = Readonly<Record<string, BundledPaintKit>>;

/** The kit `name`'s bundled packs, each manifest and profile read, ready for its brushes to be read from. */
export const readBundledStampPaintPacks = (name: string, { manifests, profiles }: BundledPaintKit): Record<string, ProfiledStampPaintPack> =>
  Object.fromEntries(Object.entries(manifests).map(([pack, manifest]) => [pack, {
    kit: name, pack, manifest: readStampPaintPack(manifest, name),
    profiles: Object.fromEntries(Object.entries(profiles[pack] ?? {}).map(([brush, stored]) => [brush, stampBrushProfileFromStored(stored)])),
  }]));

/** How a kit's paint mixes: in pigment, its own pigments by key, where its `paint` says so; else either way. */
export type PaintKitMixing<S extends PaintKit> =
  S extends { paint: { pigments: infer P extends Readonly<Record<string, PaintPigmentAppearance>> } } ? StampPigmentMixing<P> : StampPaintMixing;

/** A kit's brush as it paints: read from its pack's source, with its media, the role's or else its pack's. */
export type PaintKitBrush = StampBrush & { media: StampBrushMedia };

/**
 * A kit ready to paint with: each of its brushes read from its pack's source with its media, its palette, its paper, and how its
 * paint mixes (its pigments with it, for a kit that paints in pigment).
 */
export type ResolvedPaintKit<S extends PaintKit = PaintKit> = {
  name: string;
  brushes: { readonly [K in keyof S['brushes']]: PaintKitBrush };
  palette: S['palette'];
  paper: StampPaintPaper;
  mixing: PaintKitMixing<S>;
};

/** `kit`'s mixing, as its resolved type says. */
export function paintKitMixing<S extends PaintKit>(kit: S): PaintKitMixing<S> {
  const mixing: StampPaintMixing = kit.paint ? { kind: 'pigment', medium: kit.paint.medium, pigments: kit.paint.pigments } : { kind: 'flat' };
  // SAFETY: where S has paint this is StampPigmentMixing of its very pigments; otherwise the type is any mixing.
  return mixing as PaintKitMixing<S>;
}

/** The medium `kit`, named `name`, probes its brushes in: its paper, its mixing and its strongest paint. */
export function paintKitProbeMedium(name: string, kit: PaintKit): StampBrushProbeMedium {
  const mixing = paintKitMixing(kit);
  return { paper: paintKitPaper(name, kit), mixing, paint: stampBrushProbePaint(mixing) };
}

/** The key of the medium `kit`, named `name`, probes in (stampBrushProbeMediumKey), its packs imported as `packs`. */
export const paintKitProbeMediumKey = (name: string, kit: PaintKit, packs: Readonly<Record<string, StampPaintPack>>): string =>
  stampBrushProbeMediumKey(paintKitProbeMedium(name, kit), stampPaintPackArchives(packs));

/** One of a kit's brushes read from its pack, or why it can't be: its pack isn't among those given, or lacks it. */
export type PaintKitBrushRead = { readonly brush: PaintKitBrush } | { readonly missing: string };

/**
 * Each of `kit`'s brushes (named `name`) by the kit's own name, read from `packs` with its media and the profile
 * its pack found for it (refused, saying why and what measures it, when none is stored at its key now).
 */
export function paintKitBrushes(name: string, kit: PaintKit, packs: Readonly<Record<string, ProfiledStampPaintPack>>): Map<string, PaintKitBrushRead> {
  return new Map(Object.entries(kit.brushes).map(([key, { pack, brush, media, colorVariation, handling }]): [string, PaintKitBrushRead] => {
    if (!packs[pack]) return [key, { missing: `its pack ${pack} isn't among ${name}'s imported packs` }];
    const found = resolveStampPaintPackBrush(packs[pack], brush);
    return [key, found ? { brush: { ...found.brush, ...(colorVariation && { colorVariation }), ...(handling && { handling }), media: media ?? kit.packs[pack].media } } : { missing: `${pack}'s manifest has no brush ${JSON.stringify(brush)}` }];
  }));
}

/**
 * `kit`, named `name`, with its brushes read from its packs' sources (paintKitBrushes). Throws on a brush its
 * packs lack, which the bundle's check (lib/paint/paint-kit/engine/project-paint-kits.ts) has already refused, or a pigment
 * keyed by other than its id.
 */
export function resolvePaintKit<S extends PaintKit>(name: string, kit: S, packs: Readonly<Record<string, ProfiledStampPaintPack>>): ResolvedPaintKit<S> {
  const brushes = Object.fromEntries([...paintKitBrushes(name, kit, packs)].map(([key, read]) => {
    if ('missing' in read) throw new Error(`stamp paint: ${name}'s brush ${key}: ${read.missing}`);
    return [key, read.brush];
  }));
  const misnamed = Object.entries(kit.paint?.pigments ?? {}).find(([key, { id }]) => key !== id);
  if (misnamed) throw new Error(`stamp paint: ${name}'s pigment ${misnamed[0]} has the id ${misnamed[1].id}; key each pigment by its id`);
  // SAFETY: brushes has an entry for each of kit.brushes' keys, mapped above.
  const resolved = brushes as ResolvedPaintKit<S>['brushes'];
  return {
    name, brushes: resolved, palette: kit.palette, paper: paintKitPaper(name, kit),
    mixing: paintKitMixing(kit),
  };
}

/** What `kit`, named `name`, paints on, its images its own packs'. */
export function paintKitPaper(name: string, kit: PaintKit): StampPaintPaper {
  const { color, image, grain } = kit.paper;
  return {
    color,
    ...(image && { image: { kit: name, ...image } }),
    ...(grain && { grain: { ...grain, image: { kit: name, ...grain.image } } }),
  };
}

/**
 * Every image a kit paints with, by pack and file, each once: its brushes' tips and grains, their duals', its
 * paper's. A project's bundle serves these alone.
 */
export function paintKitImages({ brushes, paper }: Pick<ResolvedPaintKit, 'brushes' | 'paper'>): Omit<StampBrushAsset, 'kit'>[] {
  const assets = [
    ...Object.values(brushes).flatMap((brush) => stampBrushImages(brush).map(({ image }) => image)),
    ...(paper.image ? [paper.image] : []),
    ...(paper.grain ? [paper.grain.image] : []),
  ];
  const byKey = new Map(assets.map(({ pack, file }) => [`${pack}/${file}`, { pack, file }]));
  return [...byKey.values()];
}
