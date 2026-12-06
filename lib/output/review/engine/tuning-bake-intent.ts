import type { ResolvedTuning } from '#lib/platform/tuning/models/tuning.ts';

import type { ContactEvidence } from '#lib/platform/tuning/models/pose-joint.ts';

type BrokenRun = { id: string; label: string; from: number; end: number; samples?: (ContactEvidence & {frame: number})[] };

/** Record evidence on the landing's source clock while its exact rig and values are available. */
export function tuningBakeIntent(resolved: ResolvedTuning<unknown>) {
  if (!resolved.breakages) return undefined;
  const last = new Map<string, BrokenRun>(), runs: BrokenRun[] = [];
  for (let frame = 0; frame < resolved.frames; frame++) {
    for (const {id, label, evidence} of resolved.breakages(frame)) {
      let run = last.get(id);
      if (run?.end === frame && run.label === label) run.end++;
      else {
        run = {id, label, from: frame, end: frame + 1};
        last.set(id, run);
        runs.push(run);
      }
      if (evidence) (run.samples ??= []).push({frame, ...evidence});
    }
  }
  return runs.length ? { instruction: 'Make the finished performance hit this landed sketch. Repair the listed contacts in the rig.', breakages: runs } : undefined;
}
