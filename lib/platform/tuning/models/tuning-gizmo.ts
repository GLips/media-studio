import type { ResolvedTuning, TuningCanvasGrip, TuningJson, TuningKnob, TuningPoint, TuningRect, TuningValues } from './tuning.ts';

type GizmoInspection = Pick<ResolvedTuning<unknown>, 'region' | 'grips' | 'moveGrip'>;
type Projection = ({ at: TuningPoint } | { region: TuningRect; at?: TuningPoint })
  & Pick<TuningCanvasGrip, 'guide' | 'audition'>;

/** Bind a projector and its inverse to one resolution. Points and rectangles use fractions of the shot.
 * Return null off screen. A lone point gets the grip's hit surface. A lone region puts the grip at its centre.
 * The host captures this inverse at grab and passes cumulative displacement. */
export function defineTuningGizmo<T extends TuningJson>(knob: TuningKnob<T>, values: TuningValues, spec: {
  target: string; label: string; axis: TuningCanvasGrip['axis'];
  project(frame: number): Projection | null;
  move(frame: number, from: TuningPoint, to: TuningPoint): T;
}): GizmoInspection {
  function project(frame: number) {
    const projection = spec.project(frame);
    if (!projection) return null;
    if ('region' in projection) {
      const { region } = projection;
      const at = projection.at ?? { x: region.x + region.width / 2, y: region.y + region.height / 2 };
      return { ...projection, region, at };
    }
    const { at } = projection;
    return { ...projection, at, region: { ...at, width: 0, height: 0 } };
  }
  return {
    region: (target, frame) => target === spec.target ? project(frame)?.region ?? null : null,
    grips(frame) {
      const projection = project(frame);
      return projection ? [{ knob: knob.id, target: spec.target, label: spec.label, axis: spec.axis,
        at: projection.at, guide: projection.guide, audition: projection.audition }] : [];
    },
    moveGrip(grip, frame, from, to) {
      if (grip.knob !== knob.id || grip.target !== spec.target) throw new Error('Grip belongs to another gizmo');
      const next = spec.move(frame, from, to);
      if (!knob.editor.validate(next)) throw new Error(`Invalid gesture value for ${knob.id}`);
      return { ...values, [knob.id]: next };
    },
  };
}

/** Share one picture between any number of projected controls. Targets may have several handles. */
export function combineTuningGizmos(...gizmos: readonly GizmoInspection[]): GizmoInspection {
  return {
    region(target, frame) {
      const bounds = gizmos.flatMap(gizmo => gizmo.region(target, frame) ?? []);
      if (!bounds.length) return null;
      const x = Math.min(...bounds.map(box => box.x)), y = Math.min(...bounds.map(box => box.y));
      return { x, y, width: Math.max(...bounds.map(box => box.x + box.width)) - x,
        height: Math.max(...bounds.map(box => box.y + box.height)) - y };
    },
    grips: frame => gizmos.flatMap(gizmo => gizmo.grips(frame)),
    moveGrip(grip, frame, from, to) {
      const owner = gizmos.find(gizmo => gizmo.grips(frame).some(item => item.knob === grip.knob && item.target === grip.target));
      if (!owner) throw new Error(`No handle for ${grip.knob} on ${grip.target} at frame ${frame}`);
      return owner.moveGrip(grip, frame, from, to);
    },
  };
}
