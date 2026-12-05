import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { Play } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { colors, radius } from '#web/shared/ui/theme.stylex.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

const styles = stylex.create({
  plot: { position: 'relative', height: '84px', touchAction: 'none', backgroundColor: colors.ground, borderRadius: radius.control },
  svg: { display: 'block', width: '100%', height: '100%' },
});
export function plotY(value: number, low: number, high: number) {
  return 90 - 80 * (value - low) / (high - low);
}
export const plotX = (fraction: number) => 4 + 92 * fraction;

const startAnimation = (el: SVGAnimateElement | null) => el?.beginElement();

export function TuningResponsePlot({ values, progress, low, high, label, children }: {
  values: readonly number[]; progress?: readonly number[]; low: number; high: number; label: string; children?: ReactNode;
}) {
  const [replay, play] = useState(0);
  const ys = values.map(value => plotY(value, low, high));
  const points = ys.map((y, i) => `${plotX(progress?.[i] ?? i / (ys.length - 1))},${y}`).join(' ');
  return <>
    <Box {...stylex.props(styles.plot)}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={label} {...stylex.props(styles.svg)}>
        <line x1="4" x2="96" y1={plotY(1, low, high)} y2={plotY(1, low, high)} stroke={colors.mark} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
        <line x1="4" x2="96" y1={plotY(0, low, high)} y2={plotY(0, low, high)} stroke={colors.line} vectorEffect="non-scaling-stroke" />
        <polyline points={points} fill="none" stroke={colors.cream} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {replay > 0 && <circle key={replay} cx="4" cy={ys[0]} r="1.8" fill={colors.accent}>
          <animate attributeName="cx" from="4" to="96" dur="1.2s" begin="indefinite" ref={startAnimation} fill="freeze" />
          <animate attributeName="cy" values={ys.join(';')} keyTimes={progress?.join(';')} dur="1.2s" begin="indefinite" ref={startAnimation} fill="freeze" />
        </circle>}
      </svg>
      {children}
    </Box>
    <UnstyledButton title="Play this response over normalized time" aria-label={`Play ${label}`} fz="xs"
      {...stylex.props(s.textButton)} onClick={() => play(count => count + 1)}><Play size={12} />Play response</UnstyledButton>
  </>;
}
