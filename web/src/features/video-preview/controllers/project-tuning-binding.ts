import type { TuningRoundKey, TuningSubject } from '#lib/platform/tuning/models/tuning.ts';

type BoundSource = { project: string; tuning?: { bindings: readonly { subject: TuningSubject; path: string }[] }; epoch?: string };

/** Match the exact declared artifact in this project's checkout, or its video on a source-only review route. */
export function projectTuningRound(project: string, modules: BoundSource, path?: string): TuningRoundKey | null {
  if (modules.project !== project || !modules.tuning || !modules.epoch) return null;
  const binding = modules.tuning.bindings.find(b => (b.subject.kind === 'still' || b.subject.composition === project) && (path === undefined ? b.subject.kind === 'video' : b.path === path));
  return binding ? { project, subject: binding.subject, epoch: modules.epoch } : null;
}
