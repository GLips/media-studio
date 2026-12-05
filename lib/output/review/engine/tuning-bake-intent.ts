import type { ResolvedTuning } from '#lib/platform/tuning/models/tuning.ts';

type BrokenRun = { id: string; label: string; from: number; end: number };

/** Record evidence on the landing's source clock while its exact rig and values are available. */
export function tuningBakeIntent(resolved: ResolvedTuning<unknown>) {
  if (!resolved.breakages) return undefined;
  const last = new Map<string, BrokenRun>(), runs: BrokenRun[] = [];
  for (let frame = 0; frame < resolved.frames; frame++) {
    for (const {id, label} of resolved.breakages(frame)) {
      const previous = last.get(id);
      if (previous?.end === frame && previous.label === label) previous.end++;
      else {
        const run = {id, label, from: frame, end: frame + 1};
        last.set(id, run);
        runs.push(run);
      }
    }
  }
  return runs.length ? { instruction: 'Make the finished performance hit this landed sketch. Repair the listed contacts in the rig.', breakages: runs } : undefined;
}
