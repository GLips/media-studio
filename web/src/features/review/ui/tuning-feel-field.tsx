import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useMemo, useRef, type PointerEvent } from 'react';
import type { TuningKnob, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { colors, radius } from '#web/shared/ui/theme.stylex.ts';
import { plotX, plotY, TuningResponsePlot } from './tuning-response-plot.tsx';

const styles = stylex.create({
  handle: { position: 'absolute', transform: 'translate(-50%, -50%)', width: '22px', height: '22px', display: 'grid',
    placeItems: 'center', color: colors.cream, touchAction: 'none', cursor: 'ns-resize' },
  dot: { width: '10px', height: '10px', backgroundColor: colors.ground, borderWidth: '2px', borderStyle: 'solid',
    borderColor: colors.cream, borderRadius: radius.pill },
  at: (x: number, y: number) => ({ left: `${x}%`, top: `${y}%` }),
});
const progress = Array.from({ length: 49 }, (_, i) => i / 48);
type FeelProps = {
  knob: TuningKnob; value: number; values: TuningValues; disabled: boolean; begin: () => void; cancel: () => void;
  preview: (value: number) => void; land: (value: number) => void; edit: (value: number) => void;
};

/** Find the part of the swing that changes most across the rig's range. Pull that point
 * on the trace and solve for the setting that makes the sampled rig pass through it. */
export function TuningFeelField({ knob, value, values, disabled, begin, cancel, preview, land, edit }: FeelProps) {
  const { min = 0, max = 1, step, response } = knob.editor;
  const drag = useRef<{ pointer: number; start: number; y: number; height: number; last: number;
    range: number; base: number; cancel: () => void } | null>(null);
  useEffect(() => () => { drag.current?.cancel(); }, []);
  const family = useMemo(() => {
    if (!response) return null;
    const curves = [min, (min + max) / 2, max].map(setting => progress.map(t => response(setting, t, values)));
    const spread = progress.map((_, i) => Math.max(...curves.map(c => c[i])) - Math.min(...curves.map(c => c[i])));
    const index = spread.indexOf(Math.max(...spread));
    const top = step ? min + step * Math.floor((max - min) / step + 1e-8) : max;
    const divisions = Math.max(1, Math.min(96, step ? Math.round((top - min) / step) : 96));
    const stops = Array.from({ length: divisions + 1 }, (_, i) => {
      const raw = min + (top - min) * i / divisions;
      const setting = step ? Number((min + step * Math.round((raw - min) / step)).toPrecision(13)) : raw;
      return { setting, at: response(setting, progress[index], values) };
    });
    return { index, stops, travel: Math.max(...stops.map(s => s.at)) - Math.min(...stops.map(s => s.at)),
      low: Math.min(0, ...curves.flat()), high: Math.max(1, ...curves.flat()) };
  }, [min, max, step, response, values]);
  if (!family || !response) return null;
  const { index, stops } = family, samples = progress.map(t => response(value, t, values));
  const low = Math.min(family.low, ...samples), high = Math.max(family.high, ...samples);
  function move(e: PointerEvent<HTMLButtonElement>) {
    const g = drag.current;
    if (!g || g.pointer !== e.pointerId) return;
    const y = g.base + (g.y - e.clientY) / (g.height * .8) * g.range;
    let nearest = { setting: g.start, at: g.base };
    for (const stop of stops) {
      if (Math.abs(stop.at - y) < Math.abs(nearest.at - y)) nearest = stop;
    }
    g.last = nearest.setting;
    preview(g.last);
  }
  function finish(save: boolean) {
    const g = drag.current;
    if (!g) return;
    drag.current = null;
    if (save && g.last !== g.start) land(g.last); else cancel();
  }
  return <TuningResponsePlot values={samples} low={low} high={high} label={`${knob.label} response`}>
    <UnstyledButton role="slider" aria-orientation="vertical" aria-label={`Shape ${knob.label}`} disabled={disabled}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={`${value} ${knob.unit ?? ''}`.trim()}
      title={`Drag to shape ${knob.label}`}
      {...stylex.props(styles.handle, styles.at(plotX(progress[index]), plotY(samples[index], low, high)))}
      onPointerDown={e => {
        const height = e.currentTarget.parentElement?.getBoundingClientRect().height;
        if (!height || e.button !== 0 || drag.current) return;
        // Give a subtle change in timing at least half the graph height of pointer travel.
        const range = Math.min(high - low, family.travel * 1.6);
        drag.current = { pointer: e.pointerId, start: value, y: e.clientY, height, last: value, range, base: samples[index], cancel };
        e.currentTarget.setPointerCapture(e.pointerId);
        begin();
      }} onPointerMove={move} onPointerUp={e => { if (drag.current?.pointer === e.pointerId) { move(e); finish(true); } }}
      onPointerCancel={() => finish(false)} onLostPointerCapture={() => finish(false)}
      onKeyDown={e => {
        if (e.key === 'Escape' && drag.current) { e.stopPropagation(); finish(false); return; }
        const dir = Number(['ArrowRight', 'ArrowUp'].includes(e.key)) - Number(['ArrowLeft', 'ArrowDown'].includes(e.key));
        if (!dir) return;
        e.preventDefault(); e.stopPropagation();
        const requested = value + dir * (step ?? (max - min) / 100) * (e.shiftKey ? 10 : 1);
        const next = Number(Math.max(min, Math.min(stops.at(-1)!.setting, requested)).toPrecision(13));
        if (next !== value) edit(next);
      }}><Box component="span" {...stylex.props(styles.dot)} /></UnstyledButton>
  </TuningResponsePlot>;
}
