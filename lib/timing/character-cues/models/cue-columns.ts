// cue-columns.ts: a character's exposure sheet over its compiled tracks. Each column owns some controls and draws them on
// its own drawingSchedule: every cell (a write on one of its controls) starts a fresh exposure at its own time, so a key
// lands on its exact frame, then holds or steps on ones or twos until the next. A column's overlap lands its writes that
// many of its drawings late. Leaves no column claims are left to the look's drawing.
//
// A column draws within the look's drawing: under a stepped (painted) look it is never finer than the look, and a cell
// shows from the look's next drawing, because a painting redraws only on its own schedule.

import { CUE_TIME_SLACK, drawingSchedule, type DrawingCadence, type DrawingSchedule } from '#lib/timing/drawings/models/drawing-schedule.ts';
import type { AnyCueCharacter, CueExposure } from './cue-character.ts';
import { cueSchemaLeaves, type CueLeaf, type CueSchema } from './cue-state.ts';

/** What a column needs of a track's write. `lands` is when its key is reached, which a held exposure shows: a move's end. */
export type CueColumnWrite = { readonly start: number; readonly lands: number; readonly row: number; readonly target: (t: number) => CueLeaf };

/** A character's columns read against its schema: which column owns each leaf, and each column's terms. */
export type CueColumnPlan = {
  readonly names: readonly string[];
  readonly exposures: readonly CueExposure[];
  /** Each column's overlap, in drawings of each cell's own exposure. */
  readonly overlaps: readonly number[];
  /** By schema leaf: the column drawing it, or undefined for the look's drawing. */
  readonly leafColumn: readonly (number | undefined)[];
};

/** The paths the root column carries beside its own: where the character stands, and its squash. */
export const CUE_ROOT_PATHS = ['actor.position', 'actor.squash'] as const;

function checkExposure(on: CueExposure, owner: string): void {
  if (on !== 'hold' && !(Number.isSafeInteger(on) && on > 0)) throw new Error(`${owner}: exposure is a whole number of frames or 'hold', not ${on}`);
}

/** The character's columns against `schema` (whose character sits under `character.`), checked once. */
export function planCueColumns(columns: AnyCueCharacter['columns'], schema: CueSchema, scene: string): CueColumnPlan {
  const entries = Object.entries(columns ?? {});
  const leafColumn: (number | undefined)[] = schema.paths.map(() => undefined);
  // A leaf goes to the column claiming it by the longest path, so `expression.look` takes gaze out of `expression`.
  const depth: number[] = schema.paths.map(() => -1), claimedBy = new Map<string, string>();
  const claim = (c: number, path: string, leaves: readonly number[]) => {
    const name = entries[c][0], other = claimedBy.get(path);
    if (other !== undefined) throw new Error(`score for scene ${scene}: columns ${other} and ${name} both claim ${path}`);
    claimedBy.set(path, name);
    const d = path.split('.').length;
    for (const leaf of leaves) if (d > depth[leaf]) [depth[leaf], leafColumn[leaf]] = [d, c];
  };
  const roots = entries.filter(([, column]) => column.root).map(([name]) => name);
  if (roots.length > 1) throw new Error(`score for scene ${scene}: columns ${roots.join(' and ')} both carry the root`);
  for (const [c, [name, column]] of entries.entries()) {
    const owner = `score for scene ${scene}, column ${name}`;
    checkExposure(column.on, owner);
    const overlap = column.overlap ?? 0;
    if (!(Number.isSafeInteger(overlap) && overlap >= 0)) throw new Error(`${owner}: overlap is a whole number of drawings, not ${overlap}`);
    if (overlap > 0 && column.on === 'hold') throw new Error(`${owner}: a held column has no drawings to overlap by`);
    for (const path of column.writes) claim(c, `character.${path}`, cueSchemaLeaves(schema, `character.${path}`));
    if (column.root) for (const path of CUE_ROOT_PATHS) claim(c, path, cueSchemaLeaves(schema, path));
  }
  return {
    names: entries.map(([name]) => name),
    exposures: entries.map(([, column]) => column.on),
    overlaps: entries.map(([, column]) => column.overlap ?? 0),
    leafColumn,
  };
}

/** How a row exposes its cells: its own `on`, and whether it kills overlap. */
export type CueRowExposureOf = (row: number) => { readonly on: CueExposure | undefined; readonly kills: boolean };

/**
 * The tracks as drawn: each overlapping column's writes landed that many drawings late, but a killing row's. A write
 * overtaken by one written after it (a killed key landing first) is dropped, since the later key takes the control.
 */
export function lagCueTracks<W extends CueColumnWrite>(tracks: readonly (readonly W[])[], plan: CueColumnPlan, exposureOf: CueRowExposureOf, fps: number): readonly (readonly W[])[] {
  return tracks.map((track, leaf) => {
    const column = plan.leafColumn[leaf], overlap = column === undefined ? 0 : plan.overlaps[column];
    if (column === undefined || !overlap) return track;
    const drawn = track.map((w) => {
      const { on = plan.exposures[column], kills } = exposureOf(w.row);
      const lag = kills || on === 'hold' ? 0 : overlap * on / fps;
      return lag ? { ...w, start: w.start + lag, lands: w.lands + lag, target: (t: number) => w.target(t - lag) } : w;
    });
    return drawn.filter((w, k) => !drawn.slice(k + 1).some((later) => later.start <= w.start + CUE_TIME_SLACK)).toSorted((a, b) => a.start - b.start);
  });
}

/**
 * When a column's drawing at a time was taken, whether it was a hold (which shows its cell's key as it landed), and
 * the score row whose cell started its exposure, numbered from 1 as the score's errors name rows (null before any).
 */
export type CueExposureAt = { readonly time: number; readonly landed: boolean; readonly rowTime: number | null; readonly rowNumber: number | null };

const cadenceOf = (on: CueExposure, fps: number): DrawingCadence => on === 'hold' ? 'held' : { fps: fps / on };

/**
 * Each column's exposures over the drawn tracks: a phase at every cell, exposed by the cell's row's `on` or else the
 * column's. Two rows starting one column's exposure together must agree on it.
 */
export function cueColumnExposures(
  plan: CueColumnPlan, tracks: readonly (readonly CueColumnWrite[])[], exposureOf: CueRowExposureOf, fps: number, scene: string,
): readonly ((t: number) => CueExposureAt)[] {
  return plan.names.map((name, c) => {
    const cells: { start: number; row: number; on: CueExposure }[] = [];
    for (const [leaf, track] of tracks.entries()) {
      if (plan.leafColumn[leaf] !== c) continue;
      for (const w of track) cells.push({ start: w.start, row: w.row, on: exposureOf(w.row).on ?? plan.exposures[c] });
    }
    cells.sort((a, b) => a.start - b.start);
    const phases: typeof cells = [];
    for (const cell of cells) {
      const last = phases.at(-1);
      if (!last || cell.start - last.start > CUE_TIME_SLACK) {
        checkExposure(cell.on, `score for scene ${scene}, row ${cell.row + 1}`);
        phases.push(cell);
      } else if (last.on !== cell.on) {
        throw new Error(`score for scene ${scene}: rows ${last.row + 1} and ${cell.row + 1} start column ${name}'s exposure together, on ${last.on} and on ${cell.on}`);
      }
    }
    const schedule: DrawingSchedule = drawingSchedule(cadenceOf(plan.exposures[c], fps), phases.map((p) => ({ at: p.start, cadence: cadenceOf(p.on, fps) })));
    return (t: number) => {
      const phase = phases.findLast((p) => p.start <= t + CUE_TIME_SLACK);
      // Before its first cell a column has nothing to draw but its start, and a hold's first drawing (at 0) mustn't run ahead of `t`.
      return { time: Math.min(schedule.at(t).time, t), landed: (phase?.on ?? plan.exposures[c]) === 'hold', rowTime: phase?.start ?? null, rowNumber: phase ? phase.row + 1 : null };
    };
  });
}
