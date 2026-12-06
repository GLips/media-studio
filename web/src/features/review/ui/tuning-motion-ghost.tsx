import { Box, Text } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useMemo } from 'react';
import type { ResolvedTuning, TuningCanvasGrip } from '#lib/platform/tuning/models/tuning.ts';
import { colors, radius, spacing } from '#web/shared/ui/theme.stylex.ts';

const s = stylex.create({
  overlay: { position: 'absolute', inset: 0, pointerEvents: 'none' },
  drawing: { width: '100%', height: '100%' },
  caption: { position: 'absolute', bottom: spacing.gap, left: spacing.gap, paddingInline: spacing.gap, borderRadius: radius.control,
    backgroundColor: colors.panel, color: colors.cream },
});

type GhostSource = Pick<ResolvedTuning<never>, 'grips' | 'frames' | 'fps'>;
const sameGrip = (a: TuningCanvasGrip, b: TuningCanvasGrip) => a.knob === b.knob && a.target === b.target;

/** Sample the captured take at the same picture time even when the director drags the playhead with a timing edit. */
export function TuningMotionGhost({ before, now, frame, selected }: {
  before: GhostSource; now: readonly TuningCanvasGrip[]; frame: number; selected?: string | null;
}) {
  const past = useMemo(() => frame < before.frames ? before.grips(frame) : [], [before, frame]);
  const moved = now.flatMap(grip => {
    const old = past.find(p => sameGrip(p, grip));
    if (!old) return [];
    const distance = Math.hypot(grip.at.x - old.at.x, grip.at.y - old.at.y);
    return distance > .001 ? [{ grip, old, distance }] : [];
  });
  // A timing control can move several handles. Mark the largest displacement unless the edited handle itself moved.
  const change = moved.find(m => m.grip.knob === selected) ?? moved.toSorted((a,b) => b.distance - a.distance)[0];
  const knob = change?.grip.knob, target = change?.grip.target;
  const path = useMemo(() => {
    if (!knob) return '';
    const radiusFrames = Math.max(1, Math.round(before.fps * .1));
    const points = [];
    for (let f = Math.max(0, frame - radiusFrames); f <= Math.min(before.frames - 1, frame + radiusFrames); f++) {
      const at = before.grips(f).find(g => g.knob === knob && g.target === target)?.at;
      if (at) points.push(`${at.x},${at.y}`);
    }
    return points.join(' ');
  }, [before, frame, knob, target]);
  if (!change) return null;
  const { old, grip } = change;
  return <Box {...stylex.props(s.overlay)}>
    <svg aria-hidden="true" viewBox="0 0 1 1" preserveAspectRatio="none" {...stylex.props(s.drawing)}>
      <polyline points={path} fill="none" stroke={colors.ground} strokeWidth="4" vectorEffect="non-scaling-stroke"/>
      <polyline points={path} fill="none" stroke={colors.cream} strokeDasharray="3 3" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
      <line x1={old.at.x} y1={old.at.y} x2={grip.at.x} y2={grip.at.y} stroke={colors.cream} strokeWidth="1" vectorEffect="non-scaling-stroke"/>
      <circle cx={old.at.x} cy={old.at.y} r=".005" fill={colors.ground} stroke={colors.cream} strokeWidth="2" vectorEffect="non-scaling-stroke"/>
      <circle cx={grip.at.x} cy={grip.at.y} r=".004" fill={colors.cream} stroke={colors.ground} strokeWidth="1" vectorEffect="non-scaling-stroke"/>
    </svg>
    <Text size="xs" {...stylex.props(s.caption)}>Dotted path · {grip.label ?? target} before this edit</Text>
  </Box>;
}
