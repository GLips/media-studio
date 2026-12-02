// Check the pixels a refining pass sees when some or all of its dry prefix survives on the device.
import { paintingCanvasPrefix } from '#lib/paint/document/models/painting-canvas-prefix.ts';
import { painting } from '#lib/paint/document/models/painting-source.ts';
import { readPaintingCanvas } from '#lib/paint/document/studio/painting-canvas-reader.ts';
import { createStampPaintCostTally } from '#lib/paint/painting/models/stamp-paint-costs.ts';
import type { StampRaster } from '#lib/paint/painting/models/stamp-raster.ts';
import { forgetStampSheetFilm } from '#lib/paint/painting/studio/stamp-sheet-films.ts';
import { solveStampSheet } from '#lib/paint/painting/studio/stamp-sheet-solver.ts';
import type { StampGateWashCheck } from '../models/stamp-gate-layer.ts';
import { STAMP_GATE_EARTH_MIX, STAMP_GATE_POOL_MIX, STAMP_GATE_ROUND_REF, STAMP_GATE_SHEET_PAPER, stampGateSheetBrushOf } from '../models/stamp-gate-sheets.ts';
import { stampGateRejection, withStampGateSheetOwner } from './stamp-gate-sheet-owner.ts';

const grid = { columns: 48, rows: 32, x0: 0.5, y0: 0.5, cell: 1 };

function dryPrefix(count: number) {
  const layers = [STAMP_GATE_POOL_MIX, STAMP_GATE_EARTH_MIX, STAMP_GATE_POOL_MIX, STAMP_GATE_EARTH_MIX].slice(0, count).map((mix, i) => ({
    key: `film-${i}`, washes: [{ key: `wash-${i}`, wetHistory: false, applications: [{
      kind: 'stamps', placements: [{ x: 9 + 10 * i, y: 16 }], brush: STAMP_GATE_ROUND_REF, diameterPx: 16, seed: `dab-${i}`, charge: { kind: 'paint', mix },
    }] }],
  } as const));
  const evaluation = painting({ default: () => ({ widthPx: grid.columns, heightPx: grid.rows, paper: STAMP_GATE_SHEET_PAPER, medium: 'watercolour', layers }) });
  return paintingCanvasPrefix(evaluation, stampGateSheetBrushOf, grid);
}

/** Number of sampled pixels whose straight colour or coverage differs. */
function changedPixels(a: StampRaster, b: StampRaster) {
  return a.cover.reduce((sum, alpha, i) => sum + Number(alpha !== b.cover[i] || a.rgb[3 * i] !== b.rgb[3 * i]
    || a.rgb[3 * i + 1] !== b.rgb[3 * i + 1] || a.rgb[3 * i + 2] !== b.rgb[3 * i + 2]), 0);
}

export async function checkStampGateDryResume(): Promise<StampGateWashCheck[]> {
  const prefix = dryPrefix(3), full = dryPrefix(4), program = full.programs[0], costs = createStampPaintCostTally();
  const fresh = await withStampGateSheetOwner(owner => readPaintingCanvas(owner, full, costs));
  const coldEntries = costs.take().counts.get('entries run');
  return withStampGateSheetOwner(async owner => {
    const before = await readPaintingCanvas(owner, prefix);
    const grown = await readPaintingCanvas(owner, full, costs), growth = costs.take().counts;
    const { films } = await solveStampSheet(owner, program);
    forgetStampSheetFilm(owner, films[1].key);
    // Reject at validation, after sealing the replacement film. Its decisions and both neighbours are still known.
    const stopped = 'dry stream interrupted';
    const failure = await stampGateRejection(solveStampSheet(owner, program, { costs: {
      ...costs, timing: phase => phase === 'check wait' ? () => { throw new Error(stopped); } : costs.timing(phase),
    } }));
    costs.take();
    const retried = await readPaintingCanvas(owner, full, costs), retry = costs.take().counts;
    const added = changedPixels(before, fresh), incremental = changedPixels(fresh, grown), repaired = changedPixels(fresh, retried);
    const middleCovered = fresh.cover[16 * grid.columns + 19] > 0;
    return [{
      id: 'sheet/dry-resume: appended film', passed: coldEntries === 4 && added > 0 && growth.get('film hits') === 3 && growth.get('entries run') === 1 && incremental === 0,
      detail: `cold ran ${coldEntries}, appended film changed ${added} pixels; ${growth.get('film hits')} films reused, ${growth.get('entries run')} entries run, ${incremental} pixels differ from cold`,
    }, {
      id: 'sheet/dry-resume: retry after partial eviction', passed: middleCovered && failure === stopped && retry.get('film hits') === 3 && retry.get('entries run') === 1 && repaired === 0,
      detail: `${failure ?? 'stream completed'}; retry reused ${retry.get('film hits')} films, ran ${retry.get('entries run')} entries, ${repaired} pixels differ from cold`,
    }];
  });
}
