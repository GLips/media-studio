import type { TuningReview } from '#lib/platform/tuning/models/tuning.ts';
import { frameJobFn, requestFrameFn } from './tuning-frame-functions.ts';

/** Checked-frame commands for the ordinary review controller. A result always carries the values and frame it drew. */
export const tuningFrames: Pick<TuningReview, 'requestFrame' | 'frameJob'> = {
  requestFrame: request => requestFrameFn({ data: request }),
  frameJob: id => frameJobFn({ data: id }),
};
