import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SurfaceEvidence, SubjectSurfaceAddress } from '#lib/paint/subject/models/subject-evidence.ts';
import { bindSubjectSurfaceStroke } from '#lib/paint/subject-painting/models/subject-surface-strokes.ts';
import { stampRasterOf } from '#lib/paint/painting/models/stamp-raster.ts';
import { stampRingsDistance } from '#lib/paint/painting/models/stamp-region.ts';
import { techniqueSurfaceBirths } from './technique-surface-strokes.ts';
import { techniqueSurfaceSites } from './technique-surface-sites.ts';

const width = 104, grid = { x0: 0, y0: 0, columns: width, rows: 78, cell: 1 };
const picture = stampRasterOf(grid);
picture.cover.fill(1);
function sheets(height: number): SurfaceEvidence {
  return { layout: grid, convention: 'view-x-right-y-down-z-toward-viewer', part: new Int16Array(width * grid.rows),
    normals: new Float32Array(width * grid.rows * 3), restPosition: new Float32Array(width * grid.rows * 3),
    depth: new Float32Array(width * grid.rows).fill(10), coverage: new Float32Array(width * grid.rows).fill(1),
    projector: {
      addressAt({ x, y }): SubjectSurfaceAddress | undefined {
        if (y >= height) return undefined;
        const piece = x < width / 2 ? 'small' : 'large', unit = piece === 'small' ? 1 / 128 : 2;
        return { subject: 'paper', part: 'sheet', piece, side: 1, rest: [x * unit, y * unit, 0], extent: 208, coordinates: [] };
      },
      project({ rest: [x, y], piece }) {
        const unit = piece === 'small' ? 1 / 128 : 2;
        return { x: x / unit, y: y / unit, depth: 10, facing: 1 };
      },
    } };
}

test('the surface lattice parcels revealed page area at the pass density and clips repair paint to its missing contact', () => {
  const home = sheets(26), surface = sheets(78), banks = new Map([[0, { surface: home, picture, generation: '0' }]]);
  const stroke = bindSubjectSurfaceStroke({ kind: 'stroke', key: 'repair', seed: 'repair', brush: { kit: 'ink', brush: 'round' },
    diameterPx: 18, subpaths: [[{ x: 6, y: 13 }, { x: 83, y: 13 }]], charge: { kind: 'paint', mix: { parts: [{ pigment: '#555555', amount: 1 }], strength: 1 } } }, home, { x: 22, y: 13 });
  assert.ok(stroke);
  const selection = { banks, birthFor: () => 0, repairs: new Map([[0, [stroke]]]) };
  const fill = techniqueSurfaceSites(picture, surface, { step: 13, generation: '0', fill: { ...selection, held: [] } });
  assert.equal(fill.revealedPixels, 52 * width);
  for (const left of [0, width / 2]) {
    // Each half contains exactly sixteen complete 13 px squares, in two very different rest coordinate systems.
    assert.equal(fill.sites.filter(s => s.y >= 26 && s.x >= left && s.x < left + width / 2).length, 16);
  }
  const repairsLaid = fill.sites.filter(s => s.fill!.kind === 'repair');
  assert.ok(repairsLaid.length > 0);
  for (const site of fill.sites) {
    const region = site.fill!.clip.region;
    assert.ok(region?.kind === 'polygon');
    assert.ok(stampRingsDistance(region.rings, site.x, site.y) > 0);
    const otherSide = site.x < width / 2 ? width / 2 : width / 2 - 1;
    assert.ok(stampRingsDistance(region.rings, otherSide, site.y) < 0, 'a path spanning both pieces can fill only the charge side');
    assert.ok(stampRingsDistance(region.rings, site.x, site.fill!.kind === 'repair' ? 27 : 13) < 0);
    assert.ok(stampRingsDistance(region.rings, 28, 1) < 0);
  }
  const finer = { ...selection, repairs: new Map(), earlierFills: fill.fillRegions };
  const detail = techniqueSurfaceSites(picture, surface, { step: 3, generation: '0', fill: { ...finer, held: [] } });
  assert.equal(detail.repairPixels, fill.repairPixels, 'the finer pass can correct the whole coarse patch without a fine birth record');
  assert.ok(detail.sites.filter(s => s.fill!.kind === 'repair').length > repairsLaid.length);
  const intermediate = techniqueSurfaceSites(picture, surface, { step: 3, generation: '0', fill: { ...finer, held: [stroke] } });
  assert.equal(intermediate.repairPixels, 0);
  assert.equal(techniqueSurfaceSites(picture, surface, { step: 3, generation: '0', fill: { ...finer, earlierFills: intermediate.fillRegions, held: [] } }).repairPixels, fill.repairPixels);
  const residual = techniqueSurfaceSites(picture, surface, { step: 1, generation: '0', fill: { ...selection, repairs: new Map(), held: [stroke] },
    needsPaint: p => p.x >= 20 && p.x < 24 && p.y === 13 });
  assert.equal(residual.repairPixels, 4, 'only measured errors survive, even under held strokes on previously seen material');
  assert.equal(residual.revealedPixels, 0);
  assert.equal(residual.sites.length, 4);
  const covered = techniqueSurfaceSites(picture, surface, { step: 13, generation: '0', fill: { ...selection, held: [stroke] } });
  assert.equal(covered.repairPixels, 0);
  assert.equal(covered.sites.filter(s => s.fill!.kind === 'repair').length, 0);
});

const sites = (on: typeof picture, n: number) => techniqueSurfaceSites(on, undefined,
    { step: 13, generation: String(techniqueSurfaceBirths(n, 1).forSlot('sheet')) }).sites;

test('a new generation is born in material coordinates and follows a translation on a cold seek', () => {
  const translated = { ...picture, grid: { ...grid, x0: 3, y0: 2 } };
  const birth = sites(picture, 9), moved = sites(translated, 9);
  assert.ok(birth.length > 30);
  assert.deepEqual(birth.map(s => [s.slot, s.i, s.j]), moved.map(s => [s.slot, s.i, s.j]));
  for (const [i, p] of birth.entries()) {
    const q = moved[i];
    assert.ok(Math.hypot(p.x + 3 - q.x, p.y + 2 - q.y) < 1e-9);
    assert.ok(p.address.rest.every((v, j) => Math.abs(v - q.address.rest[j]) < 1e-9));
  }
  assert.notDeepEqual(sites(translated, 8), moved);
  assert.deepEqual(sites(translated, 9), moved);
});
