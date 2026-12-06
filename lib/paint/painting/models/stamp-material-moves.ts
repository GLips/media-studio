import type { Move } from '#lib/platform/tuning/models/move.ts';

/** The physical palette is allocated before drawing. Each move therefore names its destination material. */
export type StampMaterialMoves<M> = {
  kind: 'moves';
  base: M;
  moves: readonly (Omit<Move<M>, 'to'> & { readonly to: M })[];
};

/** Fit the base and every goal to a pigment amount or a flat colour, preserving their common move timing. */
export function mapStampMaterial<M, U>(score: StampMaterialMoves<M>, fit: (material: M) => U): StampMaterialMoves<U> {
  return { kind: 'moves', base: fit(score.base), moves: score.moves.map(({ to, ...timing }) => ({ ...timing, to: fit(to) })) };
}

/** Every material the compositor needs to fit before it can draw the performance. */
export const stampMaterialPalette = <M>(score: StampMaterialMoves<M>) => [score.base, ...score.moves.map(move => move.to)];
