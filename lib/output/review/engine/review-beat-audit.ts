import type { ResolvedTuning, TuningGroup, TuningKnob } from '#lib/platform/tuning/models/tuning.ts';

const frameUnit = /^(?:f|fr|frm|frames?|exposures?)(?:\.|s)?$/i;
const frameCount = /(?:\d\s*(?:f|fr|frm|frames?|exposures?)\b|\bin (?:frames|exposures)\b|\((?:fr|frames?)\))/i;
const propertyPath = /\p{L}[._]\p{L}/u;
function plainName(id: string, label: string, description?: string) {
  if (!label.trim() || propertyPath.test(label) || !/\p{L}/u.test(label))
    throw new Error(`Give ${id} a plain-language label`);
  if (!description?.trim() || description.trim() === label.trim() || propertyPath.test(description))
    throw new Error(`Describe what changing ${label} does in plain language`);
  if (frameCount.test(label) || frameCount.test(description))
    throw new Error(`Show the timing of ${label} in seconds`);
}
function headline(label: string, controls: readonly string[]) {
  if (controls.length < 1 || controls.length > 3)
    throw new Error(`${label} shows ${controls.length} controls. Choose one to three for its default view.`);
}

/** Audit the director's actual default views. Every editable control, including a timing edge or a detail, needs human copy and display units. */
export function checkTuningPresentation(knobs: readonly Pick<TuningKnob, 'id' | 'label' | 'unit' | 'description'>[], groups: readonly TuningGroup[], resolved: ResolvedTuning<unknown>) {
  for (const knob of knobs) {
    plainName(knob.id, knob.label, knob.description);
    if (frameUnit.test(knob.unit?.trim() ?? ''))
      throw new Error(`Show the timing of ${knob.label} in seconds`);
  }
  if (!resolved.beats?.length) {
    for (const group of groups) headline(group.label, group.knobs.map(knob => knob.id));
    return;
  }
  const ids = new Set<string>(), covered = new Set<string>(), known = new Set(knobs.map(k => k.id));
  for (const beat of resolved.beats) {
    plainName(beat.id, beat.label, beat.description);
    if (!beat.id || ids.has(beat.id)) throw new Error(`Missing or duplicate beat ID: ${beat.id}`);
    ids.add(beat.id);
    if (!Number.isSafeInteger(beat.from) || !Number.isSafeInteger(beat.end) || beat.from < 0 || beat.from >= beat.end || beat.end > resolved.frames)
      throw new Error(`Invalid time span for ${beat.label}: ${beat.from}–${beat.end}`);
    headline(beat.label, beat.controls);
    const controls = [...beat.controls, ...beat.details ?? []];
    if (new Set(controls).size !== controls.length) throw new Error(`Duplicate control on ${beat.label}`);
    for (const id of controls) {
      if (!known.has(id)) throw new Error(`Unknown control ${id} on ${beat.label}`);
      covered.add(id);
    }
    if (beat.curve && !resolved.propertyTracks?.some(p => p.id === beat.curve)) throw new Error(`Missing curve on ${beat.label}`);
  }
  for (const id of known) if (!covered.has(id)) throw new Error(`Place ${id} on a beat or in its details`);
}
