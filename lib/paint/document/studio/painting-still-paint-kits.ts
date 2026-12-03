// painting-still-paint-kits.ts: `@paint-kits` for a still's page (engine/painting-still.ts), so a painting source
// that imports `#studio` bundles. It serves no kit: Node resolves the source's brushes and hands them in with the
// request, so the page never reads a kit by name, and a source that calls paintKit there throws naming it.
import type { BundledPaintKits } from '#lib/paint/paint-kit/models/paint-kit.ts';

const paintingStillKits: BundledPaintKits = {};
export default paintingStillKits;
