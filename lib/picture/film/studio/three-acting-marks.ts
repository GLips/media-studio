// three-acting-marks.ts: how a scene marks the actors it builds in three.js for a playblast's strip (acting-marks.ts).
// A mark rides on the object itself, as a motion tag does on an element: a draft's ThreeStage finds marked objects in
// the scene it was handed, so whatever builds the actor (a kit's character, a project's own rig) marks it once, and
// every shot that stages it reports it. Marks are held by object, not copied: a clone is unmarked.

import { Box3, Vector3, type Camera, type Object3D } from 'three/webgpu';
import type { ActingActorMark, ActingFailure, ActingFrameMark, ActingPoint } from '../models/acting-marks.ts';

const actorMarks = new WeakMap<Object3D, ActingActorMarking>(), partNames = new WeakMap<Object3D, string>();

/**
 * An actor's mark as a scene gives it. `failures` is a check run only in a draft, which reads the marks: a full
 * render pays nothing for it.
 */
export type ActingActorMarking = Omit<ActingActorMark, 'failures'> & { readonly failures?: () => readonly ActingFailure[] };

/** Marks `root` as an actor: everything under it is its body, and its marked parts are its own. */
export function markActingActor(root: Object3D, mark: ActingActorMarking): void {
  actorMarks.set(root, mark);
}

/**
 * Marks `part` (a glove, a shoe, a stick's tip) as tracked: its origin's path is drawn as a trail on the strip, and a
 * failure naming `name` rings it. Its nearest marked ancestor is the actor it belongs to.
 */
export function markActingPart(part: Object3D, name: string): void {
  partNames.set(part, name);
}

/**
 * Every marked actor in `scene` as `camera` sees it on frame `frame`, drawn by stage `stage`, its points placed in a
 * box `box` of the video's pixels (the stage's). The camera's matrices must be current, as they are once it has rendered.
 */
export function readActingMarks(scene: Object3D, camera: Camera, { stage, frame, box }: {
  stage: string; frame: number; box: { x: number; y: number; w: number; h: number };
}): ActingFrameMark[] {
  const toVideo = (world: Vector3): ActingPoint => {
    const ndc = world.clone().project(camera);
    return [box.x + ((ndc.x + 1) / 2) * box.w, box.y + ((1 - ndc.y) / 2) * box.h];
  };
  const marks: ActingFrameMark[] = [];
  scene.updateMatrixWorld();
  scene.traverseVisible((root) => {
    const mark = actorMarks.get(root);
    if (!mark) return;
    const parts: Record<string, ActingPoint> = {};
    root.traverseVisible((part) => {
      const name = partNames.get(part);
      if (name !== undefined) parts[name] = toVideo(part.getWorldPosition(new Vector3()));
    });
    const bounds = new Box3().setFromObject(root);
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => toVideo(new Vector3(
      i & 1 ? bounds.max.x : bounds.min.x, i & 2 ? bounds.max.y : bounds.min.y, i & 4 ? bounds.max.z : bounds.min.z)));
    const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y);
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    const { failures, ...said } = mark;
    marks.push({ ...said, ...(failures && { failures: failures() }), stage, frame, parts, box: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y } });
  });
  return marks;
}
