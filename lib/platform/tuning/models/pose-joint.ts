const joint = Symbol('rig joint');
export type PoseJoint = { readonly [joint]: true; readonly min: number; readonly max: number };

/** Declare a joint's full sketch travel on the rig. Contacts and collisions are separate pose checks. */
export function definePoseJoint({min, max}: { min: number; max: number }): PoseJoint {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) throw new Error('A joint needs finite, ordered limits');
  return Object.freeze({ [joint]: true as const, min, max });
}

export type ContactEvidence = { requested: {x: number; y: number}; achieved: {x: number; y: number}; unit: string };
type PoseCheck<Pose, Point> = { id: string; label: string; evidence?(this: void, pose: Pose): ContactEvidence; locate(this: void, pose: Pose): Point | null };
const violation = Symbol('rig observation');
export type PoseBreakage<Point> = { [violation]: true; id: string; label: string; at: Point; evidence?: ContactEvidence };

/** Declare the rig's known failures. Each test returns the affected joint's location only when it breaks. */
export function definePoseChecks<Pose, Point>(checks: readonly PoseCheck<Pose, Point>[]) {
  if (new Set(checks.map(check => check.id)).size !== checks.length || checks.some(check => !check.id.trim() || !check.label.trim())) {
    throw new Error('Pose checks need distinct IDs and visible labels');
  }
  return (pose: Pose): PoseBreakage<Point>[] => checks.flatMap(({id, label, locate, evidence}) => {
    const at = locate(pose);
    return at === null ? [] : [{ [violation]: true as const, id, label, at, ...(evidence && {evidence: evidence(pose)}) }];
  });
}
