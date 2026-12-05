import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Tuning, TuningSubject } from '#lib/platform/tuning/models/tuning.ts';
import { tuningGroups } from '#lib/platform/tuning/models/tuning-groups.ts';
import { initialTuningValues } from '#lib/platform/tuning/models/tuning-values.ts';

type Source = Tuning<unknown> & { bindings: readonly { subject: TuningSubject; path: string }[] };

/** Report the time a control's authored placements cover, counting overlapping targets only once. */
function coverage(intervals: readonly { from: number; end: number }[], frames: number) {
  let covered = 0, cursor = 0;
  for (const { from, end } of intervals.toSorted((a, b) => a.from - b.from)) {
    const stop = Math.min(frames, end);
    covered += Math.max(0, stop - Math.max(cursor, from));
    cursor = Math.max(cursor, stop);
  }
  return covered;
}

function auditSource(tuning: Source) {
  const declared = new Set(tuningGroups(tuning.groups).knobs.map(knob => knob.id));
  for (const knob of tuning.knobs) {
    if (!declared.delete(knob.id)) throw new Error(`Control ${knob.id} must belong to exactly one group`);
  }
  if (declared.size) throw new Error(`Grouped controls missing from the piece: ${[...declared].join(', ')}`);
  const defaults = initialTuningValues(tuning.knobs);
  return tuning.bindings.map(({ subject, path }) => {
    const { lanes, fps, frames } = tuning.resolve(subject, defaults);
    for (const preset of tuning.presets) tuning.resolve(subject, preset.values);
    const groups = tuning.groups.map(group => ({
      label: group.label, controls: group.knobs.map(({ id, label, initial, unit }) => {
        const lane = lanes.find(l => l.id === id);
        const seconds = lane?.intervals.length ? coverage(lane.intervals, frames) / fps : undefined;
        const brief = subject.kind !== 'still' && subject.kind !== 'frame' && seconds !== undefined && seconds < 0.25;
        return { id, label, initial, unit, seconds, ...(brief && { note: 'Brief accent. Audition it in context or fold it into the phrase.' }) };
      }),
    }));
    return { path, groups };
  });
}

/** Inspect live declarations and their presets without opening a round or touching the project's review history. */
export async function projectTuningAudit(projectDir: string) {
  await import('#lib/output/render/engine/tsx-test-hooks.ts');
  const paths = ['video.tsx', 'stills.tsx'].map(name => join(projectDir, name)).filter(existsSync);
  const rows = await Promise.all(paths.map(async path => {
    // SAFETY: these are the same project entry modules and tuning exports loaded by the composition and review worker.
    const { tuning } = await import(pathToFileURL(path).href) as { tuning?: Source };
    return tuning ? auditSource(tuning) : [];
  }));
  return rows.flat();
}

export function formatTuningAudit(subjects: Awaited<ReturnType<typeof projectTuningAudit>>) {
  return subjects.map(({ path, groups }) => [path, ...groups.flatMap(group => [
    `  ${group.label}`,
    ...group.controls.map(c => `    ${c.label} · ${c.seconds === undefined ? 'whole piece' : Number(c.seconds.toFixed(2)) + ' s'}${c.note ? ' · ' + c.note : ''}`),
  ])].join('\n')).join('\n\n') || 'This project has no live tuning declarations.';
}
