import { Box, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import type { TuningResolvedLane } from '#lib/platform/tuning/models/tuning.ts';
import { tuningTime } from './tuning-time.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

export function TuningAppearances({ intervals, fps, seek }: {
  intervals: TuningResolvedLane['intervals']; fps: number; seek: (frame: number) => void;
}) {
  return <Box {...stylex.props(s.section)}>
    {intervals.map(({ from, end }, index) => <Box key={from + '-' + end} {...stylex.props(s.group)}>
      <Text size="xs">Appearance {index + 1}</Text>
      <UnstyledButton {...stylex.props(s.button)} onClick={() => seek(from)}>Start {tuningTime(from, fps)}</UnstyledButton>
      <UnstyledButton {...stylex.props(s.button)} onClick={() => seek(end - 1)}>End {tuningTime(end - 1, fps)}</UnstyledButton>
    </Box>)}
  </Box>;
}
