import type { TuningGroup } from './tuning.ts';

/** Group controls by the subject of a director's note. A control inherits the group's placements unless it supplies its own. */
export function tuningGroups(authored: readonly TuningGroup[]) {
  const groupIds = new Set<string>(), controlIds = new Set<string>();
  const groups = authored.map(group => {
    if (!group.id.trim() || !group.label.trim() || !group.knobs.length) throw new Error('A tuning group needs an ID, a name and at least one control');
    if (groupIds.has(group.id)) throw new Error(`Duplicate tuning group: ${group.id}`);
    groupIds.add(group.id);
    const knobs = group.knobs.map(knob => {
      if (controlIds.has(knob.id)) throw new Error(`Control ${knob.id} must belong to exactly one group`);
      controlIds.add(knob.id);
      return !knob.placements.length && group.placements ? { ...knob, placements: group.placements } : knob;
    });
    return { ...group, knobs };
  });
  return { groups, knobs: groups.flatMap(group => group.knobs) };
}
