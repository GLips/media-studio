// paint-kits.ts: the private kits a project paints with, as its bundle serves them (`@paint-kits`,
// written by lib/paint/paint-kit/engine/project-paint-kits.ts from the kits its project.ts names; in Node, every
// kit in the workspace, by lib/paint/paint-kit/engine/node-paint-kits.ts).
//
// A scene takes a kit by name, typed by its paint-kit.ts:
//   import type watercolorKit from '#paint-kits/watercolor/paint-kit.ts';
//   const watercolor = paintKit<typeof watercolorKit>('watercolor');
// and paints with `watercolor.brushes.wash`, `watercolor.palette.moss` and `watercolor.paper`.

import kits from '@paint-kits';
import type { StampBrushAsset } from '#lib/paint/brush/models/stamp-brush.ts';
import { readBundledStampPaintPacks, resolvePaintKit, type ResolvedPaintKit, type PaintKit } from '../models/paint-kit.ts';

const bundled = (name: string) => {
  const kit = kits[name];
  if (!kit) throw new Error(`stamp paint: the project's project.ts doesn't name the kit ${JSON.stringify(name)} in \`kits\`${Object.keys(kits).length ? ` (it names ${Object.keys(kits).join(', ')})` : ''}`);
  return kit;
};

/** The kit `name` from the project's project.ts, ready to paint with. */
export function paintKit<S extends PaintKit = PaintKit>(name: string): ResolvedPaintKit<S> {
  const entry = bundled(name), { kit } = entry, packs = readBundledStampPaintPacks(name, entry);
  return resolvePaintKit(name, kit as S, packs);
}

/** Where the bundle serves an image of a kit. */
export function stampPaintAssetUrl({ kit, pack, file }: StampBrushAsset): string {
  const url = bundled(kit).images[`${pack}/${file}`];
  // Only the images the kit's brushes and paper use are bundled: a brush from its packs it doesn't name has none.
  if (!url) throw new Error(`stamp paint: ${kit}'s bundle has no ${pack}/${file}; name the brush that uses it in work/paint-kits/${kit}/paint-kit.ts and bundle again`);
  return url;
}
