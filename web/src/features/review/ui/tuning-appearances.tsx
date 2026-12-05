import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { LocateFixed } from 'lucide-react';
import type { TuningResolvedLane } from '#lib/platform/tuning/models/tuning.ts';
import { tuningTime } from './tuning-time.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

export function TuningAppearances({ intervals, fps, seek }: {
  intervals: TuningResolvedLane['intervals']; fps: number; seek: (frame: number) => void;
}) {
  return <Box {...stylex.props(s.group)}>
    {intervals.map(({ from, end }) => {
      const duration = end - from < 2 ? tuningTime(from, fps) : `${Number((from / fps).toFixed(2))}–${tuningTime(end, fps)}`;
      return <UnstyledButton key={from} title={`Jump to ${duration}`} aria-label={`Jump to ${duration}`}
        {...stylex.props(s.textButton)} onClick={() => seek(from)}><LocateFixed size={13} />{duration}</UnstyledButton>;
    })}
  </Box>;
}
