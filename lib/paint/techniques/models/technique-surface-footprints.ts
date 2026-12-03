// Index the contact-width path on its material owners, in the page coordinates of the supplied applications.
import type { SubjectSurfaceStroke } from '#lib/paint/subject-painting/models/subject-surface-strokes.ts';
import type { Clip } from '#lib/paint/document/models/painting-document.ts';
import { stampGridContours, stampPolygonBox, stampSegmentDistanceSquared, stampSegmentsOf, type StampPoint, type StampSampleGrid } from '#lib/paint/painting/models/stamp-region.ts';

export type TechniqueSurfaceFootprint = Pick<SubjectSurfaceStroke, 'application' | 'owners'>;

export function techniqueStrokeFootprints(strokes: readonly TechniqueSurfaceFootprint[], step: number) {
  type Path = { record: number; segments: ReturnType<typeof stampSegmentsOf>; radius2: number; owners: readonly string[] };
  const bins = new Map<string, Path[]>(), tile = 2 * step;
  for (const [index, stroke] of strokes.entries()) for (const path of stroke.application.subpaths) {
    const radius = stroke.application.diameterPx / 2, box = stampPolygonBox(path, radius);
    const entry = { record: index + 1, segments: stampSegmentsOf(path), radius2: radius ** 2, owners: stroke.owners };
    for (let y = Math.floor(box.y0 / tile); y <= Math.floor(box.y1 / tile); y++) {
      for (let x = Math.floor(box.x0 / tile); x <= Math.floor(box.x1 / tile); x++) {
        const key = `${x},${y}`, bin = bins.get(key);
        if (bin) bin.push(entry);
        else bins.set(key, [entry]);
      }
    }
  }
  return ({ x, y }: StampPoint, owner: string) => {
    const bin = bins.get(`${Math.floor(x / tile)},${Math.floor(y / tile)}`);
    return bin?.find(({ segments, radius2, owners }) => {
      if (!owners.includes(owner)) return false;
      for (let i = 0; i < Math.max(1, segments.ax.length - 1); i++) {
        if (stampSegmentDistanceSquared(segments, i, x, y) <= radius2) return true;
      }
      return false;
    })?.record ?? 0;
  };
}

/** Sites share an outline only within one connected fill region and one frontmost material side. */
export function techniqueSurfaceFillClips(regions: Int32Array, samples: readonly ({ owner: string } | undefined)[], grid: StampSampleGrid) {
  const labels = new Uint32Array(regions.length), clips: Clip[] = [];
  return (start: number): Clip => {
    if (labels[start]) return clips[labels[start] - 1];
    const pixels = [start], label = clips.length + 1;
    labels[start] = label;
    let left = start % grid.columns, right = left, top = Math.floor(start / grid.columns), bottom = top;
    const region = regions[start], owner = samples[start]?.owner;
    const visit = (k: number) => {
      if (regions[k] !== region || labels[k] || samples[k]?.owner !== owner) return;
      labels[k] = label;
      pixels.push(k);
    };
    for (let i = 0; i < pixels.length; i++) {
      const k = pixels[i], x = k % grid.columns, y = Math.floor(k / grid.columns);
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      if (x > 0) visit(k - 1);
      if (x + 1 < grid.columns) visit(k + 1);
      visit(k - grid.columns);
      visit(k + grid.columns);
    }
    const columns = right - left + 3, rows = bottom - top + 3, values = new Float32Array(columns * rows);
    for (const k of pixels) values[(Math.floor(k / grid.columns) - top + 1) * columns + k % grid.columns - left + 1] = 1;
    const rings = stampGridContours({ columns, rows, values, cell: grid.cell, x0: grid.x0 + (left - 1) * grid.cell, y0: grid.y0 + (top - 1) * grid.cell }, 0.5);
    const clip: Clip = { region: { kind: 'polygon', rings } };
    clips.push(clip);
    return clip;
  };
}
