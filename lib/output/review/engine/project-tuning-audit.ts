import { validatePropertyGraph } from '#lib/platform/tuning/models/tuning-object.ts';
import { retimeTrackEvent } from '#lib/platform/tuning/models/property-retime.ts';
import { sampleTuningExtreme } from './tuning-extremes.ts';
import { checkTuningPresentation } from './review-beat-audit.ts';
import { checkTuningRange, tuningRange } from './review-range-audit.ts';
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
  if (!tuning.objects) throw new Error('Declare an owning object for each directable property');
  const declared = new Set(tuningGroups(tuning.objects).knobs.map(knob => knob.id));
  for (const knob of tuning.knobs) {
    if (!declared.delete(knob.id)) throw new Error(`Control ${knob.id} must belong to exactly one declared object`);
  }
  if (declared.size) throw new Error(`Grouped controls missing from the piece: ${[...declared].join(', ')}`);
  const defaults = initialTuningValues(tuning.knobs);
  return tuning.bindings.map(({ subject, path }) => {
    const resolved = tuning.resolve(subject, defaults);
    validatePropertyGraph(tuning.knobs, resolved);
    checkTuningPresentation(tuning.knobs, tuning.groups, resolved);
    const { lanes, fps, frames } = resolved;
    for (const knob of tuning.knobs) {
      const lane = lanes.find(l => l.id === knob.id);
      const range = tuningRange(knob, lane);
      const numeric = range && [range.min, range.max];
      const valuesAtEnds = numeric ?? knob.editor.extremes ?? knob.editor.choices;
      if (!valuesAtEnds?.length) throw new Error(`Declare representative extremes for ${knob.label} (${knob.id})`);
      const events = resolved.eventTracks?.find(track => track.id === knob.id);
      const endpointsOfEvents = events?.events.filter(e => !events.locked.has(e.id)).flatMap(e => {
        const bounds = events.bounds?.(e.id) ?? { min:0,max:events.end-events.from-1 };
        return [bounds.min,bounds.max].map(f => retimeTrackEvent(events,e.id,f+events.from).value);
      }) ?? [];
      const prop = resolved.propertyTracks?.find(track => track.id === knob.id);
      const endpointKeys = prop ? [prop.from,prop.end-1].map(f => prop.key(f,prop.sample(f))[prop.id]) : [];
      const candidates = [...valuesAtEnds, ...endpointKeys, ...endpointsOfEvents, ...(knob.comparison ?? []).map(option => option.value)];
      for (const value of candidates) {
        const values = { ...defaults, [knob.id]: value };
        try {
          const candidate = tuning.resolve(subject, values);
          checkTuningPresentation(tuning.knobs, tuning.groups, candidate);
          sampleTuningExtreme(candidate, knob, values);
        } catch (error) {
          throw new Error(`${knob.id} = ${JSON.stringify(value)}: ${String(error)}`, {cause: error});
        }
      }
    }
    for (const preset of tuning.presets) tuning.resolve(subject, preset.values);
    const groups = tuning.groups.map(group => ({
      label: group.label, controls: group.knobs.map(knob => {
        const { id, label, initial, unit } = knob;
        const lane = lanes.find(l => l.id === id);
        const seconds = lane?.intervals.length ? coverage(lane.intervals, frames) / fps : undefined;
        const brief = subject.kind !== 'still' && subject.kind !== 'frame' && seconds !== undefined && seconds < 0.25;
        const range = tuningRange(knob, lane);
        const note = [checkTuningRange(knob, fps, resolved.propertyTracks?.find(p => p.id === id)), brief && 'Brief accent. Audition it in context or fold it into the phrase.'].filter(Boolean).join(' ');
        return { id, label, initial, unit, seconds, range, ...(note && { note }) };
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
