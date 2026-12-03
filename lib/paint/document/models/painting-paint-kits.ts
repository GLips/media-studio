// painting-paint-kits.ts: what a document's brushes and paper assets are checked against: each kit's brushes, read as
// its bundle reads them, and the pack files it can serve. Kits are private and machine-local (work/paint-kits/), so this
// is built from whatever loaded them (Node's kit reader, a bundle's `@paint-kits`) and handed to the check;
// a check without one leaves brushes and assets to the compiler. Inside a project the catalogue holds only the kits
// its project.ts names, and of each only the images its bundle serves.

import { stampBrushDiameterProblem, stampBrushSizedDiameter } from '#lib/paint/brush/models/stamp-brush-profile.ts';
import type { BrushRef, StampBrush, StampBrushAsset, StampBrushMedia } from '#lib/paint/brush/models/stamp-brush.ts';
import {
  readBundledStampPaintPacks, paintKitBrushes, paintKitImages, paintKitPaper, type BundledPaintKits, type PaintKitBrush,
} from '#lib/paint/paint-kit/models/paint-kit.ts';

/**
 * One kit as a document is checked against it: its brushes by its own names, each with its media and profile; those
 * it names that can't be read here (their pack isn't imported, or lacks them), each with why; and the files it serves
 * by `<pack>/<file>`.
 */
export type PaintingKitEntry = {
  readonly brushes: ReadonlyMap<string, PaintKitBrush>;
  readonly unread: ReadonlyMap<string, string>;
  readonly files: ReadonlySet<string>;
};

/**
 * The kits a document may name, by name, and whose they are: a project's (`declared`, the names its project.ts
 * lists, which a bundle serves alone) or, with `declared` null, every kit the workspace holds.
 */
export type PaintingKitCatalogue = { readonly kits: ReadonlyMap<string, PaintingKitEntry>; readonly declared: readonly string[] | null };

/**
 * The catalogue of `paint-kits`, their brushes read as a bundle reads them (paintKitBrushes). With `declared` (a
 * project's project.ts `paint-kits`), only the kits named there, each serving only its brushes' and paper's images, as
 * the project's bundle does (project-paint-kits.ts); without, every file the imported packs list, as a still is served.
 */
export function paintingKitCatalogue(kits: BundledPaintKits, declared: readonly string[] | null): PaintingKitCatalogue {
  const served = Object.entries(kits).filter(([name]) => declared === null || declared.includes(name));
  return {
    declared,
    kits: new Map(served.map(([name, entry]) => {
      const brushes = new Map<string, PaintKitBrush>(), unread = new Map<string, string>();
      for (const [key, read] of paintKitBrushes(name, entry.kit, readBundledStampPaintPacks(name, entry))) {
        if ('brush' in read) brushes.set(key, read.brush);
        else unread.set(key, read.missing);
      }
      const images = Object.keys(entry.images);
      const bundled = declared === null
        ? null
        : new Set(paintKitImages({ brushes: Object.fromEntries(brushes), paper: paintKitPaper(name, entry.kit) }).map(({ pack, file }) => `${pack}/${file}`));
      return [name, { brushes, unread, files: new Set(bundled ? images.filter((file) => bundled.has(file)) : images) }];
    })),
  };
}

/** Why `catalogue` holds no kit `name`: its project's project.ts doesn't name it, or no kit is called that. */
export function paintingKitMissing({ kits, declared }: PaintingKitCatalogue, name: string): string {
  if (declared === null) return `names kit ${name}, which isn't one of ${[...kits.keys()].join(', ')}`;
  if (declared.includes(name)) return `names kit ${name}, which the project's project.ts names and work/paint-kits/ doesn't hold`;
  return `names kit ${name}, which the project's project.ts doesn't name in kits (it names ${declared.join(', ') || 'none'})`;
}

/** Why `asset` can't be found in `paint-kits`, or null. */
export function paintingAssetProblem(kits: PaintingKitCatalogue, asset: StampBrushAsset): string | null {
  const entry = kits.kits.get(asset.kit), key = `${asset.pack}/${asset.file}`;
  if (!entry) return paintingKitMissing(kits, asset.kit);
  if (entry.files.has(key)) return null;
  if (kits.declared === null) return `${key} isn't among ${asset.kit}'s imported pack files`;
  return `${key} isn't among the images the project's bundle serves of ${asset.kit}: its brushes' tips and grains, and its paper's`;
}

/** `brush` as `paint-kits` hold it; undefined when no catalogue is known, or it doesn't name the brush or can't read it. */
export function paintingKitBrush(kits: PaintingKitCatalogue | undefined, brush: BrushRef): PaintKitBrush | undefined {
  // A source written in JS may leave its ref out or half named: the check reports that (checkBrush) and reads on.
  const { kit, brush: key }: Partial<BrushRef> = brush ?? {};
  return kit === undefined || key === undefined ? undefined : kits?.kits.get(kit)?.brushes.get(key);
}

/** Whether `brush` lays wet or dry in `paint-kits`; undefined when no catalogue is known, or it doesn't name the brush. */
export const paintingBrushMedia = (kits: PaintingKitCatalogue | undefined, brush: BrushRef): StampBrushMedia | undefined => paintingKitBrush(kits, brush)?.media;

/**
 * Why a fill can't plan its strokes by `ref`'s brush at `diameterPx` (sized as a swapped brush paints it,
 * stampBrushSizedDiameter), at the field at fault: a fill, flooded or stroked, reads its brush's measured profile,
 * which planning refuses by (stampBrushDiameterProblem).
 */
export function paintingFillBrushProblem(ref: BrushRef, diameterPx: number, brushOf: (ref: BrushRef) => StampBrush): { readonly field: 'brush' | 'diameterPx'; readonly message: string } | null {
  const sizing = stampBrushSizedDiameter(ref, diameterPx, brushOf);
  const problem = 'message' in sizing ? sizing : stampBrushDiameterProblem(brushOf(ref), sizing.diameter);
  if (problem === null) return null;
  return {
    field: problem.field === 'diameter' ? 'diameterPx' : 'brush',
    message: `a fill plans its strokes by its brush's measured profile, and ${ref.kit}'s ${ref.brush} ${problem.message}`,
  };
}
