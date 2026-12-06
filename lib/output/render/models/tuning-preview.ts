import type { TuningRoundKey, TuningValues } from '#lib/platform/tuning/models/tuning.ts';

/** A rehearsal passage on one candidate's source clock. End is exclusive. */
export type TuningPreviewRequest = { round: TuningRoundKey; values: TuningValues; from: number; end: number };
