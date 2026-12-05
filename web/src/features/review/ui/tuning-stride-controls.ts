import type { ResolvedTuning, TuningKnob, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { tuningStrideValue } from '#lib/platform/tuning/models/tuning-stride.ts';

import { tuningNudge } from './tuning-lane-clock.ts';
import type { TuningJoin } from './use-tuning-transport.ts';

export type TuningRuler = { id: string; from: TuningValues; to: TuningValues; join?: TuningJoin };

export function tuningStrideControls(
  ruler: TuningRuler,
  knob: TuningKnob,
  values: TuningValues,
  resolve: (values: TuningValues) => ResolvedTuning<unknown>,
  apply: (values: TuningValues, frame?: number) => void,
) {
  const { id } = ruler;
  const start = ruler.from[id],
    stop = ruler.to[id],
    now = values[id];
  if (id !== knob.id) return undefined;
  if (knob.editor.stride) {
    const stride = (action: 'further' | 'back-off') => {
      const next = knob.editor.stride?.(action, start, stop, now);
      return next && knob.editor.validate(next.value) && JSON.stringify(next.value) !== JSON.stringify(now) ? next : undefined;
    };
    return {
      further: stride('further')?.label ?? '', back: stride('back-off')?.label ?? '',
      next(action: 'further' | 'back-off') {
        const next = stride(action);
        if (next) apply({ ...values, [id]: next.value });
      },
    };
  }
  if (typeof start !== 'number' || typeof stop !== 'number' || typeof now !== 'number' || start === stop)
    return undefined;
  const resolved = resolve(values);
  const grip = (r: ResolvedTuning<unknown>) => r.lanes.find((l) => l.id === id)?.grip?.frame;
  const edge = grip(resolved);
  const candidate = (action: 'further' | 'back-off') => {
    if (edge !== undefined) {
      const from = grip(resolve(ruler.from)) ?? edge,
        to = grip(resolve(ruler.to)) ?? edge;
      const wanted = tuningStrideValue(action, edge, { from, to }, { min: 0, max: resolved.frames - 1, step: 1 });
      const next = wanted === edge ? values : tuningNudge(resolved, resolve, id, edge, wanted-edge).values,
        frame = grip(resolve(next));
      return { next, frame, delta: (frame ?? edge) - edge, unit: 'f' };
    }
    const { min = -Infinity, max = Infinity, step } = knob.editor;
    const number = tuningStrideValue(action, now, { from: start, to: stop }, { min, max, step });
    return { next: { ...values, [id]: number }, frame: undefined, delta: number - now, unit: knob.unit ?? '' };
  };
  const title = (action: 'further' | 'back-off') => {
    const { delta, unit } = candidate(action);
    return delta ? `${knob.label} ${delta > 0 ? '+' : ''}${Number(delta.toFixed(3))}${unit}` : '';
  };
  return {
    further: title('further'),
    back: title('back-off'),
    next: (action: 'further' | 'back-off') => {
      const { next, frame } = candidate(action);
      apply(next, frame);
    },
  };
}
