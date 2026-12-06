import type { PropertyDomain } from './property-domain.ts';
import type { TuningJson } from './tuning.ts';

export type ContactEvidence = { requested: {x: number; y: number}; achieved: {x: number; y: number}; unit: string };
/** Locate a failure in the rig's own space; keep requested and achieved points when a contact misses. */
export type RigCheck<Sample, Point> = {
  id: string; label: string;
  locate(this: void, sample: Sample): Point | null;
  evidence?(this: void, sample: Sample): ContactEvidence;
};
const violation = Symbol('rig observation');
export type PoseBreakage<Point> = { [violation]: true; id: string; label: string; at: Point; evidence?: ContactEvidence };

type Joint<Part extends string, Point> = Pick<PropertyDomain<TuningJson>, 'extremes' | 'validate'> & {
  readonly part: Part;
  mark?(this: void, pose: never): Point;
  mix(this: void, from: never, to: never, fraction: number): TuningJson;
};

/** Declare the parts of a drawn or modelled puppet. Each named joint addresses a part in its native
 * property domain; pass the joint itself to a move property. A joint can carry its rig-space mark.
 * Poses are the project's own named drawings or configurations. Test the solved sample with
 * `breakages(sample)` before projecting the resulting points through the scene camera. */
export function defineRig<const Parts extends readonly {readonly id: string}[],
  const Joints extends Readonly<Record<string, Joint<NoInfer<Parts[number]['id']>, NoInfer<Point>>>>,
  const Poses extends object, Sample, Point>(
  { parts, joints, poses, checks }: { parts: Parts; joints: Joints; poses: Poses; checks: readonly RigCheck<Sample, Point>[] },
) {
  const ids = new Set(parts.map(part => part.id));
  if (ids.size !== parts.length || parts.some(part => !part.id.trim())) throw new Error('Rig parts need distinct IDs');
  for (const [name, joint] of Object.entries(joints)) {
    if (!name.trim() || !ids.has(joint.part)) throw new Error(`Rig joint ${name} addresses unknown part '${joint.part}'`);
    if (!joint.extremes.length || !joint.extremes.every(value => joint.validate(value))) throw new Error(`Invalid travel for rig joint ${name}`);
  }
  if (new Set(checks.map(check => check.id)).size !== checks.length || checks.some(check => !check.id.trim() || !check.label.trim())) {
    throw new Error('Rig checks need distinct IDs and visible labels');
  }
  function breakages(sample: Sample): PoseBreakage<Point>[] {
    return checks.flatMap(({id, label, locate, evidence}) => {
      const at = locate(sample);
      return at === null ? [] : [{ [violation]: true as const, id, label, at, ...(evidence && {evidence: evidence(sample)}) }];
    });
  }
  return { parts, joints, poses, breakages };
}

/** A rotating joint with a full revolution is free. Otherwise stop the equivalent unwrapped
 * angle nearest the centre of its allowed arc. Degrees in and out. */
export function constrainJointAngle({min, max}: {min: number; max: number}, degrees: number) {
  if (max - min >= 360 || (degrees >= min && degrees <= max)) return degrees;
  const centre = (min + max) / 2;
  let offset = (degrees - centre) % 360;
  if (Math.abs(offset) > 180) offset -= Math.sign(offset) * 360;
  return Math.max(min, Math.min(max, centre + offset));
}
