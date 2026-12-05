import { tuningTime } from './tuning-time.ts';
import type { ResolvedTuning, TuningKnob, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { tuningStrideValue } from '#lib/platform/tuning/models/tuning-stride.ts';

import { tuningNudge } from './tuning-lane-clock.ts';
import type { TuningJoin } from './use-tuning-transport.ts';

export type TuningStrideStep = { kind: 'further' | 'back-off'; values: TuningValues; label: string; disabled: boolean; frame?: number };
export type TuningRuler = { id: string; from: TuningValues; to: TuningValues; join?: TuningJoin };

export function tuningStrideControls(
  ruler: TuningRuler,
  knob: TuningKnob,
  values: TuningValues,
  resolve: (values: TuningValues) => ResolvedTuning<unknown>,
): readonly TuningStrideStep[] | undefined {
  const { id } = ruler;
  const start = ruler.from[id],
    stop = ruler.to[id],
    now = values[id];
  if (id !== knob.id) return undefined;
  if (knob.editor.stride) {
    if (JSON.stringify(start) === JSON.stringify(stop)) return undefined;
    return (['further', 'back-off'] as const).map(kind => {
      const next = knob.editor.stride?.(kind, start, stop, now);
      const enabled = next && knob.editor.validate(next.value) && JSON.stringify(next.value) !== JSON.stringify(now);
      const label = kind === 'further' ? 'Further' : 'Back off';
      return { kind, label: next ? `${label} · ${next.label}` : label, disabled: !enabled, values: enabled ? { ...values, [id]: next.value } : values };
    });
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
      const wanted = tuningStrideValue(action, edge, { from: edge - (to - from), to: edge }, { min: 0, max: resolved.frames - 1, step: 1 });
      const next = wanted === edge ? values : tuningNudge(resolved, resolve, id, edge, wanted-edge).values,
        frame = grip(resolve(next));
      return { next, frame, delta: (frame ?? edge) - edge, unit: 'f' };
    }
    const { min = -Infinity, max = Infinity, step } = knob.editor;
    const number = tuningStrideValue(action, now, { from: now - (stop - start), to: now }, { min, max, step });
    return { next: { ...values, [id]: number }, frame: undefined, delta: number - now, unit: knob.unit ?? '' };
  };
  return (['further', 'back-off'] as const).map(kind => {
    const { next, frame, delta, unit } = candidate(kind);
    let label = 'Halfway back';
    if (!delta) {
      const direction = (stop - start) * (kind === 'further' ? 1 : -1);
      const bound = direction < 0 ? 'Minimum' : 'Maximum';
      label = `${bound} · ${frame === undefined ? Number(now.toFixed(3)) + unit : tuningTime(frame, resolved.fps)}`;
    } else if (kind === 'further') {
      if (frame !== undefined) label = `Another ${tuningTime(Math.abs(delta), resolved.fps)} ${delta < 0 ? 'earlier' : 'later'}`;
      else if (unit === '×') label = `Another ${Number((Math.abs(delta) * 100).toFixed(2))}% ${delta < 0 ? 'smaller' : 'larger'}`;
      else label = `Another ${delta > 0 ? '+' : ''}${Number(delta.toFixed(3))}${unit}`;
    }
    return { kind, label, disabled: !delta, values: next, frame };
  });
}
