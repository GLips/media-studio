// cue-tracks.ts: a score compiled into one track per control, and sampled. Each track is its control's writes in time
// order; a write blends from the value its control held as it began (a snapshot) to its target, which a move makes a
// moving one. On each control the later write wins, so a wave keeps its arm while a new expression takes the face.
//
// Everything here is a pure function of the score and the time sampled: snapshots and move entries are memoised, but
// what they hold doesn't depend on which frame asked first.

import { lookCadence, type LookCatalog } from '#lib/paint/techniques/models/look-catalog.ts';
import { CUE_TIME_SLACK, drawingSchedule, type DrawingPhase, type DrawingSchedule } from '#lib/timing/drawings/models/drawing-schedule.ts';
import { cueBlendCurve, type CueBlend, type CueBlendCurve } from './cue-blend.ts';
import { isCueChoiceMove, type AnyCueCharacter, type CueCharacterState } from './cue-character.ts';
import { cueColumnExposures, lagCueTracks, planCueColumns } from './cue-columns.ts';
import type { CueBreakdownRow, CueCast, CueFrame, CueMoveEnd, CueRow, CueVector } from './cue-score.ts';
import {
  cuePatchLeaf, cueSchema, cueSchemaLeaves, cueStateFromLeaves, cueStateLeaves, mixCueLeaf, type CueLeaf, type CuePatch, type CueState,
} from './cue-state.ts';
import { cueSecondsOf, cueTimeSeconds, type CueClock, type CueNamesOfClock, type CueTime } from './cue-time.ts';

/**
 * A compiled score: the frame at any scene time, and when its drawings start: each look's cadence from its cut, a
 * palette cue keeping the phase. Whatever draws the character redraws on `drawings` rather than keeping a clock of its own.
 */
export type CueScore<C extends AnyCueCharacter, L extends LookCatalog, Camera extends CueState> = {
  /**
   * The frame showing at scene time `t`. A stage averaging a shutter passes each exposure's moment (t + dt) as
   * `exposure`: the character keeps the drawings showing at `t`, exposed whole like a cel, while the camera and a live
   * look's unclaimed controls follow the exposure. Sampling `t + dt` alone double-exposes a drawing change.
   */
  readonly sample: (t: number, exposure?: number) => CueFrame<C, L, Camera>;
  readonly drawings: DrawingSchedule;
};

/** The squash a spring's overshoot may not pass below: a body squashed through zero would turn inside out. */
const SQUASH_FLOOR = 0.05;

type Write = {
  readonly start: number;
  /** When its key is reached: what a held exposure draws. A move's end, or its start while it plays on. */
  readonly lands: number;
  readonly row: number;
  readonly target: (t: number) => CueLeaf;
  readonly curve: CueBlendCurve;
  readonly openMove?: boolean;
};

type StageState = { character: CueState; actor: { position: CueVector; squash: number }; camera: CueState };

/** How a row plays a move: a move call's terms, all defaults for a choice's move. */
type MoveTerms = { readonly align?: string; readonly rate?: number; readonly end?: CueMoveEnd; readonly until?: CueTime<string> };

type LookSpan = { readonly start: number; readonly look: string; readonly palette: string };

export function compileCueScore<Clock extends CueClock, C extends AnyCueCharacter, L extends LookCatalog, Camera extends CueState>(
  clock: Clock, cast: CueCast<C, L, Camera>, rows: readonly CueRow<C, L, Camera, CueNamesOfClock<Clock>>[],
): CueScore<C, L, Camera> {
  const initial: StageState = { character: cast.character.initial, actor: { position: [0, 0, 0], squash: 1 }, camera: cast.camera };
  const schema = cueSchema(initial), start = cueStateLeaves(schema, initial);
  const tracks: Write[][] = schema.paths.map(() => []);
  const timing = cueSecondsOf(clock);
  const at = (time: CueTime<string>) => cueTimeSeconds(timing, time);
  const curveOf = (blend: CueBlend | undefined, from: number) => cueBlendCurve(blend ?? 'cut', timing, from);
  const where = (row: number) => `score for scene ${clock.id}, row ${row + 1}`;

  const writePatch = (row: number, seconds: number, prefix: string, patch: CuePatch<CueState>, by: CueBlend | undefined, skip?: ReadonlySet<number>) => {
    const curve = curveOf(by, seconds);
    for (const leaf of cueSchemaLeaves(schema, prefix)) {
      if (skip?.has(leaf)) continue;
      const value = cuePatchLeaf(patch, schema.paths[leaf].slice(prefix.length + 1));
      if (value !== undefined) tracks[leaf].push({ start: seconds, lands: seconds, row, target: () => value, curve });
    }
  };

  // Each move's entry: the whole character as it stood just before the move began, read lazily once the tracks exist.
  const moves: { row: number; begins: number; ends: number; leaves: readonly number[]; returns: readonly number[]; end: CueMoveEnd }[] = [];

  /** Plays `move` from row `n` at `seconds` (its `align` marker landing there), writing its controls' tracks. */
  function playMove(n: number, seconds: number, label: string, move: AnyCueCharacter['moves'][string], call: MoveTerms, by: CueBlend | undefined) {
    const rate = call.rate ?? 1;
    if (!(rate > 0 && Number.isFinite(rate))) throw new Error(`${where(n)}: ${label}'s rate must be positive, not ${rate}`);
    const marker = call.align === undefined ? 0 : move.markers?.[call.align];
    if (marker === undefined) throw new Error(`${where(n)}: ${label} has no marker ${call.align}`);
    const begins = seconds - marker / rate;
    const ends = call.until === undefined ? begins + (move.seconds ?? Infinity) / rate : at(call.until);
    if (!(ends > begins)) throw new Error(`${where(n)}: ${label} ends before it begins`);
    const leavesOf = (paths: readonly string[]) => [...new Set(paths.flatMap((path) => cueSchemaLeaves(schema, `character.${path}`)))];
    const leaves = leavesOf(move.writes), returns = move.returns ? leavesOf(move.returns) : leaves;
    if (returns.some((leaf) => !leaves.includes(leaf))) throw new Error(`${where(n)}: ${label} returns a control it doesn't write`);
    if (call.end !== undefined && call.end !== 'hold' && ends === Infinity) throw new Error(`${where(n)}: ${label} plays on until a cue ends it, so it returns only with an until`);
    const index = moves.push({ row: n, begins, ends, leaves, returns, end: call.end ?? 'hold' }) - 1;
    const local = (t: number) => Math.min(Math.max(t - begins, 0), ends - begins) * rate;
    let memo: { seconds: number; patch: CuePatch<CueState> } | undefined;
    const sampleAt = (t: number) => {
      const s = local(t);
      // SAFETY: a character's moves sample its own state, and entryOf rebuilds exactly that state from its own schema.
      if (memo?.seconds !== s) memo = { seconds: s, patch: move.sample(s, entryOf(index) as never, clock.fps) };
      return memo.patch;
    };
    const curve = curveOf(by, begins);
    for (const leaf of leaves) {
      const path = schema.paths[leaf].slice('character.'.length);
      tracks[leaf].push({ start: begins, lands: Number.isFinite(ends) ? ends : begins, openMove: ends === Infinity, row: n, curve, target: (t) => cuePatchLeaf(sampleAt(t), path) ?? entryLeaves(index)[leaf] });
    }
  }

  const rowSeconds = cueRowSeconds(rows, at, clock.fps, where);
  rows.forEach((row, n) => {
    const seconds = rowSeconds[n], { character } = cast;
    if (isCueBreakdownRow(row)) {
      const pose = character.poses[row.breakdown], posed = new Set(cueSchemaLeaves(schema, 'character').filter((leaf) =>
        cuePatchLeaf(pose, schema.paths[leaf].slice('character.'.length)) !== undefined));
      const drag = new Set((row.drag ?? []).flatMap((path) => {
        const leaves = cueSchemaLeaves(schema, `character.${path}`);
        if (!leaves.some((leaf) => posed.has(leaf))) throw new Error(`${where(n)}: breakdown ${row.breakdown} sets nothing of ${path}, so it can't drag`);
        return leaves;
      }));
      writePatch(n, seconds, 'character', pose, row.by, drag);
      return;
    }
    if (row.pose !== undefined) writePatch(n, seconds, 'character', character.poses[row.pose], row.by);
    if (row.expression !== undefined) writePatch(n, seconds, 'character', character.expressions[row.expression], row.by);
    for (const [name, value] of Object.entries(row.set ?? {})) {
      if (value === undefined) continue;
      const choice = character.choices?.[name];
      if (choice) {
        const picked = typeof value === 'string' ? choice[value] : undefined;
        if (picked === undefined) throw new Error(`${where(n)}: ${name} has no value ${String(value)}`);
        // A choice's move times itself from its row, so the row's `by` (an attitude's ease) doesn't slow it.
        if (isCueChoiceMove(picked)) playMove(n, seconds, `${name} ${String(value)}`, picked, {}, 'cut');
        else writePatch(n, seconds, 'character', picked, row.by);
        continue;
      }
      const slider = character.sliders[name];
      if (typeof value !== 'number' || !(value >= slider.min && value <= slider.max)) throw new Error(`${where(n)}: ${name} ${String(value)} is outside ${slider.min}–${slider.max}`);
      const leaf = schema.index.get(`character.${slider.path}`)!;
      tracks[leaf].push({ start: seconds, lands: seconds, row: n, target: () => value, curve: curveOf(row.by, seconds) });
    }
    if (row.position) writePatch(n, seconds, 'actor', { position: row.position }, row.by);
    if (row.squash !== undefined) {
      if (!(row.squash > 0)) throw new Error(`${where(n)}: squash must be positive, not ${row.squash}`);
      writePatch(n, seconds, 'actor', { squash: row.squash }, row.by);
    }
    if (row.camera) writePatch(n, seconds, 'camera', row.camera, row.by);
    if (row.move) playMove(n, seconds, `move ${row.move.name}`, character.moves[row.move.name], row.move, row.by);
  });

  // A returning move hands each of its controls back only where no later row has taken that control since it began.
  for (const [index, move] of moves.entries()) {
    const { end } = move;
    if (end === 'hold') continue;
    const curve = curveOf(end.return, move.ends);
    for (const leaf of move.returns) {
      if (tracks[leaf].some((w) => w.row !== move.row && w.start > move.begins && w.start <= move.ends)) continue;
      tracks[leaf].push({ start: move.ends, lands: move.ends, row: move.row, curve, target: () => entryLeaves(index)[leaf] });
    }
  }

  // Within one row a later field overrides an earlier one on the same control (a pose, then its row's glove choice or
  // move), so the row's writes on a control collapse to its last; the sort is stable, keeping their order.
  for (const [leaf, track] of tracks.entries()) {
    track.sort((a, b) => a.start - b.start);
    tracks[leaf] = track.filter((w, k) => !track.slice(k + 1).some((later) => later.row === w.row && later.start - w.start <= CUE_TIME_SLACK));
  }
  checkCueTracks(tracks, schema.paths, clock.id);
  const plan = planCueColumns(cast.character.columns, schema, clock.id);
  const exposureOf = (row: number) => ({ on: rows[row].on, kills: rows[row].overlap === false });
  const drawn = lagCueTracks(tracks, plan, exposureOf, clock.fps);
  checkCueTracks(drawn, schema.paths, clock.id);
  const exposures = cueColumnExposures(plan, drawn, exposureOf, clock.fps, clock.id);
  const exposing = new Set(tracks.flatMap((track, leaf) => plan.leafColumn[leaf] === undefined ? [] : track.map((w) => w.row)));
  rows.forEach((row, n) => {
    if ((row.on !== undefined || row.overlap === false) && !exposing.has(n)) throw new Error(`${where(n)}: its on and overlap expose columns, but it writes nothing a column claims`);
  });
  for (const move of moves) {
    const held = move.ends === Infinity && move.leaves.some((leaf) => {
      const column = plan.leafColumn[leaf];
      return column !== undefined && exposures[column](move.begins).landed;
    });
    if (held) throw new Error(`${where(move.row)}: a held column shows a move where it lands, but this one plays on until a cue ends it`);
  }

  // Moves' entries and returns read the score as written; frames read it as drawn, each column's overlap landed late.
  const leafAt = cueTrackReader(tracks, start);
  const drawnAt = plan.overlaps.some((overlap) => overlap > 0) ? cueTrackReader(drawn, start) : leafAt;
  // SAFETY: the schema was read from a StageState, so its leaves rebuild that shape, each mixed from a leaf of its own.
  const stageOf = (leaves: readonly CueLeaf[]) => cueStateFromLeaves(schema, leaves) as StageState;
  const characterLeaves = cueSchemaLeaves(schema, 'character');
  const entries = new Map<number, CueLeaf[]>();
  /** Every leaf just before move `index` began, by schema index (character leaves only are read). */
  function entryLeaves(index: number): CueLeaf[] {
    const known = entries.get(index);
    if (known) return known;
    const { begins } = moves[index], leaves = [...start];
    for (const leaf of characterLeaves) {
      const later = tracks[leaf].findIndex((w) => w.start >= begins);
      leaves[leaf] = leafAt(leaf, begins, later < 0 ? tracks[leaf].length : later);
    }
    entries.set(index, leaves);
    return leaves;
  }
  const entryOf = (index: number): CueState => stageOf(entryLeaves(index)).character;

  const columnLeaves = plan.names.map((_, c) => schema.paths.flatMap((_path, leaf) => plan.leafColumn[leaf] === c ? [leaf] : []));

  const { spans: looks, drawings } = lookSpans(cast.looks, rows.map((row, n) => ({ ...row, seconds: rowSeconds[n] })), clock);

  return {
    drawings,
    sample(t, exposure = t) {
      const span = looks.findLast((s) => s.start <= t + CUE_TIME_SLACK) ?? looks[0];
      const drawing = drawings.at(t), columns = exposures.map((exposureAt) => exposureAt(drawing.time));
      const lookTime = drawings.poseAt(t, exposure);
      const leaves = schema.paths.map((path, leaf) => {
        if (path.startsWith('camera.')) return drawnAt(leaf, exposure);
        const column = plan.leafColumn[leaf];
        if (column === undefined) return drawnAt(leaf, lookTime);
        return drawnAt(leaf, columns[column].time, undefined, columns[column].landed);
      });
      const stage = stageOf(leaves);
      const inBetween = columnLeaves.map((ofColumn, c) => !columns[c].landed && ofColumn.some((leaf) => cueTrackTravelling(drawn[leaf], columns[c].time)));
      return {
        t, drawing: drawing.index, drawingTime: lookTime, look: span.look, palette: span.palette,
        // SAFETY: the character's subtree was read from its own initial state, so it rebuilds as that state's type.
        character: stage.character as CueCharacterState<C>,
        // SAFETY: the camera's subtree was read from the cast's camera, so it rebuilds as Camera.
        camera: stage.camera as Camera,
        position: stage.actor.position, squash: Math.max(SQUASH_FLOOR, stage.actor.squash),
        columns: Object.fromEntries(plan.names.map((name, c) => [name, { rowNumber: columns[c].rowNumber, rowTime: columns[c].rowTime, drawingTime: columns[c].time, inBetween: inBetween[c] }])),
      };
    },
  };
}

const isCueBreakdownRow = <C extends AnyCueCharacter>(row: CueRow<C, LookCatalog, CueState, string> | CueBreakdownRow<C>): row is CueBreakdownRow<C> =>
  row.breakdown !== undefined;

function checkCueTracks(tracks: readonly (readonly Write[])[], paths: readonly string[], scene: string): void {
  for (const [leaf, track] of tracks.entries()) {
    for (let k = 1; k < track.length; k++) {
      if (track[k].start - track[k - 1].start <= CUE_TIME_SLACK) {
        throw new Error(`score for scene ${scene}: rows ${track[k - 1].row + 1} and ${track[k].row + 1} both set ${paths[leaf]} at ${track[k].start.toFixed(3)} s`);
      }
    }
  }
}

/**
 * A leaf's value at `t` from its track's writes before `upto` (all of them when omitted). `landed` reads the write
 * showing as its key, unblended: what a held exposure draws.
 */
function cueTrackReader(tracks: readonly (readonly Write[])[], start: readonly CueLeaf[]) {
  const snapshots = tracks.map(() => new Map<number, CueLeaf>());
  const read = (leaf: number, t: number, upto = tracks[leaf].length, landed = false): CueLeaf => {
    const track = tracks[leaf];
    let k = upto - 1;
    while (k >= 0 && track[k].start > t + CUE_TIME_SLACK) k--;
    if (k < 0) return start[leaf];
    const write = track[k];
    if (landed) return write.target(write.lands);
    const s = Math.max(0, t - write.start), target = write.target(t);
    if (s >= write.curve.settles) return target;
    let from = snapshots[leaf].get(k);
    if (from === undefined) snapshots[leaf].set(k, (from = read(leaf, write.start, k)));
    return mixCueLeaf(from, target, write.curve.progress(s), s >= write.curve.arrives);
  };
  return read;
}

/** Whether a control is still on its way to a key at `t`: its write there is blending in, or a move is playing it. */
function cueTrackTravelling(track: readonly Write[], t: number): boolean {
  const write = track.findLast((w) => w.start <= t + CUE_TIME_SLACK);
  return write !== undefined && (write.openMove === true || t - write.start < write.curve.settles - CUE_TIME_SLACK || t < write.lands - CUE_TIME_SLACK);
}

type TimedRow = { readonly breakdown?: undefined; readonly at: CueTime<string>; readonly pose?: string }
  | { readonly breakdown: string; readonly bias?: number; readonly pose?: undefined };

/**
 * Each row's time: a key's `at`; a breakdown's `bias` of the way between the pose keys listed nearest either side of
 * it, on the video frame nearest, so it keeps its place as they move.
 */
function cueRowSeconds(rows: readonly TimedRow[], at: (time: CueTime<string>) => number, fps: number, where: (row: number) => string): number[] {
  const keys = rows.map((row) => row.breakdown === undefined ? at(row.at) : NaN);
  const isPoseKey = (m: number) => rows[m].breakdown === undefined && rows[m].pose !== undefined;
  return rows.map((row, n) => {
    if (row.breakdown === undefined) return keys[n];
    const before = rows.findLastIndex((_, m) => m < n && isPoseKey(m)), after = rows.findIndex((_, m) => m > n && isPoseKey(m));
    const name = `${where(n)}: breakdown ${row.breakdown}`;
    if (before < 0 || after < 0) throw new Error(`${name} needs a pose key listed before it and one after`);
    const from = keys[before], to = keys[after], bias = row.bias ?? 0.5;
    if (!(bias > 0 && bias < 1)) throw new Error(`${name}: bias is its place between its keys, above 0 and below 1, not ${bias}`);
    if (!(to - from > CUE_TIME_SLACK)) throw new Error(`${name} sits between rows ${before + 1} and ${after + 1}, but row ${after + 1} doesn't land after row ${before + 1}`);
    const between = keys.findIndex((key, m) => isPoseKey(m) && key > from + CUE_TIME_SLACK && key < to - CUE_TIME_SLACK);
    if (between >= 0) throw new Error(`${name} sits between rows ${before + 1} and ${after + 1}, but row ${between + 1}'s pose lands between them`);
    const place = Math.round((from + bias * (to - from)) * fps) / fps;
    if (!(place - from > CUE_TIME_SLACK && to - place > CUE_TIME_SLACK)) throw new Error(`${name}: at bias ${bias} it rounds onto a key's frame, for rows ${before + 1} and ${after + 1} land too close to pass between`);
    return place;
  });
}

/**
 * Which look and palette show from when, and the drawing phases they start: a genuine look change starts a new phase at
 * its cut, redrawn at that look's cadence; a palette change doesn't.
 */
function lookSpans(
  catalog: LookCatalog, rows: readonly { seconds: number; look?: string; palette?: string | { look: string; name: string } }[], clock: CueClock,
): { spans: LookSpan[]; drawings: DrawingSchedule } {
  const scene = clock.id, first = Object.keys(catalog)[0];
  if (first === undefined) throw new Error(`score for scene ${scene}: its look catalog is empty`);
  const spans: LookSpan[] = [{ start: -Infinity, look: first, palette: catalog[first].palettes[0] }];
  const phases: DrawingPhase[] = [];
  const sorted = rows.map((row, n) => ({ ...row, n })).filter((row) => row.look !== undefined || row.palette !== undefined)
    .toSorted((a, b) => a.seconds - b.seconds);
  for (const [k, row] of sorted.entries()) {
    if (k > 0 && row.seconds - sorted[k - 1].seconds <= CUE_TIME_SLACK) throw new Error(`score for scene ${scene}: rows ${sorted[k - 1].n + 1} and ${row.n + 1} both set the look at ${row.seconds.toFixed(3)} s`);
    const now = spans.at(-1)!;
    if (row.look !== undefined) {
      const named = typeof row.palette === 'string' ? row.palette : undefined;
      const palette = named ?? catalog[row.look].palettes[0];
      if (row.look === now.look) spans.push({ ...now, start: row.seconds, palette });
      else {
        spans.push({ start: row.seconds, look: row.look, palette });
        phases.push({ at: row.seconds, cadence: lookCadence(catalog[row.look], clock.fps) });
      }
    } else if (typeof row.palette === 'object') {
      if (row.palette.look !== now.look) throw new Error(`score for scene ${scene}, row ${row.n + 1}: palette ${row.palette.name} is ${row.palette.look}'s, but ${now.look} is showing`);
      spans.push({ ...now, start: row.seconds, palette: row.palette.name });
    }
  }
  return { spans, drawings: drawingSchedule(lookCadence(catalog[first], clock.fps), phases) };
}
