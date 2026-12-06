import { validatePropertyGraph } from '#lib/platform/tuning/models/tuning-object.ts';
import { sweepControl, sweepGestures, checkMoveTravel } from './tuning-sweep.ts';
import { referenceFrames, visibleControl } from './tuning-visibility.ts';
import type { AuditReadback } from '#lib/output/render/engine/tuning-audit-frames.ts';
import { readReviewFile } from './review-file.ts';
import { latestTuningDecision, startTuningRound } from './review-round-carry.ts';
import { sampleTuningExtreme } from './tuning-extremes.ts';
import { checkTuningPresentation } from './review-beat-audit.ts';
import { checkTuningRange, tuningRange } from './review-range-audit.ts';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Tuning, TuningSubject, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { tuningGroups } from '#lib/platform/tuning/models/tuning-groups.ts';
import { initialTuningValues, sameTuningValue } from '#lib/platform/tuning/models/tuning-values.ts';

type Source = Tuning<unknown> & { bindings: readonly { subject: TuningSubject; path: string }[] };
type Effect = {take: string; gesture?: string; kind: 'picture' | 'sound'; frame: number; difference: number};

async function measureControls(reader: AuditReadback, tuning: Source, subject: TuningSubject, origins: TuningValues[]) {
  const baselines = origins.map((values, i) => {
    const origin = {values, piece: tuning.resolve(subject, values), pixels: new Map<number, Buffer>()};
    const gestures = tuning.knobs.map(knob => sweepGestures(origin.piece, knob));
    return {take: i ? 'draft' : 'original', origin, gestures};
  });
  for (const {origin, gestures} of baselines) {
    const references = tuning.knobs.flatMap((knob, i) => gestures[i].flatMap(sweep => referenceFrames(tuning, subject, knob, origin, sweep)));
    const frames = [...new Set(references)].toSorted((a, b) => a - b);
    // oxlint-disable-next-line no-await-in-loop -- each take gets one render page for all required reference frames
    if (frames.length) for (const [f, rgb] of await reader.pictures(origin.values, frames)) origin.pixels.set(f, rgb);
  }
  const effects = new Map<string, Effect[]>(), hidden: string[] = [];
  for (const [i, knob] of tuning.knobs.entries()) {
    process.stderr.write(`Tuning picture ${i + 1}/${tuning.knobs.length} · ${knob.label}\n`);
    const measured = [];
    for (const {take, origin, gestures} of baselines) {
      for (const sweep of gestures[i]) {
        // oxlint-disable-next-line no-await-in-loop -- the two takes and all three strip gestures share a browser
        const effect = await visibleControl(reader, tuning, subject, knob, origin, sweep);
        if (effect) measured.push({take, gesture: sweep.gesture, ...effect});
        else hidden.push(`${knob.label} (${knob.id}, ${take}${sweep.gesture ? ', ' + sweep.gesture : ''})`);
      }
    }
    effects.set(knob.id, measured);
  }
  if (hidden.length) throw new Error('No perceptible change across the swept range: ' + hidden.join(', '));
  return effects;
}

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

async function auditSource(tuning: Source, dir: string, pictures: boolean) {
  if (!tuning.objects) throw new Error('Declare an owning object for each directable property');
  const declared = new Set(tuningGroups(tuning.objects).knobs.map(knob => knob.id));
  for (const knob of tuning.knobs) {
    if (!declared.delete(knob.id)) throw new Error(`Control ${knob.id} must belong to exactly one declared object`);
  }
  if (declared.size) throw new Error(`Grouped controls missing from the piece: ${[...declared].join(', ')}`);
  const defaults = initialTuningValues(tuning.knobs);
  const rows = [];
  for (const {subject, path} of tuning.bindings) {
    const round = {project: basename(dir), subject, epoch: 'audit'};
    const prior = latestTuningDecision(readReviewFile(dir), round);
    const current = startTuningRound(prior, round, tuning).current.values;
    const origins = sameTuningValue(current, defaults) ? [defaults] : [defaults, current];
    const resolved = tuning.resolve(subject, defaults);
    const { lanes, fps, frames } = resolved;
    const swept = origins.map((values, i) => sweepTake(tuning, subject, values, i ? 'draft' : 'original'));
    let effects = new Map<string, Effect[]>();
    // A cue proof freezes one frame of the parent video; audit its controls over their full appearances there.
    const videoAudited = subject.kind === 'frame' && tuning.bindings.some(b => b.subject.kind === 'video' && b.subject.composition === subject.composition);
    if (pictures && !videoAudited) {
      // oxlint-disable-next-line no-await-in-loop -- subjects keep their own render session
      const {withAuditReadback} = await import('#lib/output/render/engine/tuning-audit-frames.ts');
      // oxlint-disable-next-line no-await-in-loop -- the adapter is shared
      effects = await withAuditReadback(dir, subject, reader => measureControls(reader, tuning, subject, origins));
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
        const breakages = swept.flatMap(take => take.get(id) ?? []);
        return { id, label, initial, unit, seconds, range, effects: effects.get(id), ...(breakages.length && {breakages}), ...(note && { note }) };
      }),
    }));
    rows.push({path, groups});
  }
  return rows;
}

function sweepTake(tuning: Source, subject: TuningSubject, origin: TuningValues, take: string) {
  const piece = tuning.resolve(subject, origin);
  validatePropertyGraph(tuning.knobs, piece);
  checkTuningPresentation(tuning.knobs, tuning.groups, piece);
  checkMoveTravel(piece);
  type Example = ReturnType<typeof sampleTuningExtreme>[number] & {take: string; value: TuningValues[string]};
  const result = new Map<string, Example[]>();
  for (const knob of tuning.knobs) {
    const examples = new Map<string, Example>();
    for (const {value} of sweepControl(piece, knob).probes) {
      const values = {...origin, [knob.id]: value};
      try {
        const candidate = tuning.resolve(subject, values);
        checkTuningPresentation(tuning.knobs, tuning.groups, candidate);
        checkMoveTravel(candidate);
        for (const broken of sampleTuningExtreme(candidate, knob, values)) {
          if (!examples.has(broken.id)) examples.set(broken.id, {...broken, take, value});
        }
      } catch (error) {
        throw new Error(`${knob.id} = ${JSON.stringify(value)}: ${String(error)}`, {cause: error});
      }
    }
    result.set(knob.id, [...examples.values()]);
  }
  return result;
}

/** Inspect live declarations and their presets without opening a round or touching the project's review history. */
export async function projectTuningAudit(projectDir: string, pictures = false) {
  await import('#lib/output/render/engine/tsx-test-hooks.ts');
  const paths = ['video.tsx', 'stills.tsx'].map(name => join(projectDir, name)).filter(existsSync);
  const rows = await Promise.all(paths.map(async path => {
    // SAFETY: these are the same project entry modules and tuning exports loaded by the composition and review worker.
    const { tuning } = await import(pathToFileURL(path).href) as { tuning?: Source };
    return tuning ? auditSource(tuning, projectDir, pictures) : [];
  }));
  return rows.flat();
}

export function formatTuningAudit(subjects: Awaited<ReturnType<typeof projectTuningAudit>>) {
  return subjects.map(({ path, groups }) => [path, ...groups.flatMap(group => [
    `  ${group.label}`,
    ...group.controls.flatMap(c => [
      `    ${c.label} · ${c.seconds === undefined ? 'whole piece' : Number(c.seconds.toFixed(2)) + ' s'}${c.effects?.map(e => ` · ${e.take} ${e.gesture ? e.gesture + ' ' : ''}${e.kind} changes at f${e.frame}`).join('') ?? ''}${c.note ? ' · ' + c.note : ''}`,
      ...c.breakages?.map(b => `      ${b.take} sweep · ${b.label} at f${b.frame}`) ?? [],
    ]),
  ])].join('\n')).join('\n\n') || 'This project has no live tuning declarations.';
}
