import type { DirectablePart } from './tuning-object.ts';

/** Bind the same object declarations for a video, native still or custom resolver. A property inherits its owner's placements unless it supplies its own. */
export function tuningGroups(authored: readonly DirectablePart[]) {
  const groupIds = new Set<string>(), controlIds = new Set<string>();
  const objects = authored.map(group => {
    if (!group.id.trim() || !group.label.trim() || !group.properties.length) throw new Error('A tuning group needs an ID, a name and at least one control');
    if (groupIds.has(group.id)) throw new Error(`Duplicate tuning group: ${group.id}`);
    groupIds.add(group.id);
    const knobs = group.properties.map(knob => {
      if (controlIds.has(knob.id)) throw new Error(`Control ${knob.id} must belong to exactly one group`);
      controlIds.add(knob.id);
      return !knob.placements.length && group.placements ? { ...knob, placements: group.placements } : knob;
    });
    return { ...group, properties: knobs, knobs };
  });
  return { objects, groups: objects, knobs: objects.flatMap(object => object.properties) };
}
