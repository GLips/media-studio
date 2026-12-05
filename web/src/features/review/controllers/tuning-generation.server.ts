import { projectDirectoryEpoch, type ProjectLocation } from '#web/infrastructure/studio-engine.server.ts';
import { tuningFrameJobs } from './tuning-frame-jobs.server.ts';

/** Publish only the fingerprint read from this checkout. Lost observation invalidates reusable frames. */
export function observeTuningGeneration(at: ProjectLocation) {
  try {
    const epoch = projectDirectoryEpoch(at.dir);
    tuningFrameJobs.setGeneration(at.dir, epoch);
    return epoch;
  } catch (error) {
    tuningFrameJobs.setGeneration(at.dir, null);
    throw error;
  }
}
