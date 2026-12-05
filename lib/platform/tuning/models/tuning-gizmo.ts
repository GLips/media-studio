import type { ResolvedTuning, TuningCanvasGrip, TuningJson, TuningKnob, TuningPoint, TuningRect, TuningValues } from './tuning.ts';

type GizmoInspection = Pick<ResolvedTuning<unknown>, 'region' | 'grips' | 'moveGrip'>;
type Projection = ({ at: TuningPoint } | { region: TuningRect; at?: TuningPoint })
  & { audition?: TuningCanvasGrip['audition'] };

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
        at: projection.at, audition: projection.audition }] : [];
    },
    moveGrip(grip, frame, from, to) {
      if (grip.knob !== knob.id || grip.target !== spec.target) throw new Error('Grip belongs to another gizmo');
      const next = spec.move(frame, from, to);
      if (!knob.editor.validate(next)) throw new Error(`Invalid gesture value for ${knob.id}`);
      return { ...values, [knob.id]: next };
    },
  };
}
