/** A storyboard time on this clock, or a named start or arrival on the same score. */
export type MoveTime = number | { cue: string; offset?: number } | { move: string; edge: 'start' | 'end'; offset?: number };
type Placement = { readonly id?: string; readonly at: MoveTime; readonly duration: number };
export type Timed<T extends Placement> = Omit<T, 'at'> & {readonly at: number};

/** Resolve a score's clock once, for every property that uses it. References can point forward in the declaration. */
export function resolveMoveTimes<T extends Placement>(moves: readonly T[], cues: Readonly<Record<string, number>> = {}): Timed<T>[] {
  const names = new Map<string, T>();
  for (const move of moves) {
    if (!Number.isFinite(move.duration) || move.duration < 0) throw new RangeError('A move needs a finite nonnegative duration');
    if (move.id === undefined) continue;
    if (!move.id || names.has(move.id)) throw new Error('Missing or duplicate move name: ' + move.id);
    names.set(move.id, move);
  }
  const starts = new Map<T, number>();
  function start(move: T, path: readonly string[]): number {
    const known = starts.get(move);
    if (known !== undefined) return known;
    const ref = move.at;
    let at: number;
    if (typeof ref === 'number') at = ref;
    else if ('cue' in ref) {
      if (!Object.hasOwn(cues, ref.cue)) throw new Error('Unknown storyboard cue: ' + ref.cue);
      at = cues[ref.cue] + (ref.offset ?? 0);
    } else {
      const parent = names.get(ref.move);
      if (!parent) throw new Error('Unknown move: ' + ref.move);
      if (path.includes(ref.move)) throw new Error('Circular move timing: ' + [...path, ref.move].join(' → '));
      at = start(parent, [...path, ref.move]) + (ref.edge === 'end' ? parent.duration : 0) + (ref.offset ?? 0);
    }
    if (!Number.isFinite(at) || !Number.isFinite(at + move.duration)) throw new RangeError('A move needs a finite start and arrival');
    starts.set(move, at);
    return at;
  }
  return moves.map(move => ({ ...move, at: start(move, move.id ? [move.id] : []) }));
}
