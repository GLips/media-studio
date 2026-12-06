import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { LocateFixed } from 'lucide-react';
import type { TuningResolvedLane } from '#lib/platform/tuning/models/tuning.ts';
import { tuningSpan } from './tuning-time.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

export function TuningAppearances({ intervals, fps, seek }: {
  intervals: TuningResolvedLane['intervals']; fps: number; seek: (frame: number) => void;
}) {
  return <Box {...stylex.props(s.group)}>
    {intervals.map(({ from, end }) => {
      const duration = tuningSpan(from, end, fps);
      return <UnstyledButton key={from} title={`Jump to ${duration}`} aria-label={`Jump to ${duration}`}
        {...stylex.props(s.textButton)} onClick={() => seek(from)}><LocateFixed size={13} />{duration}</UnstyledButton>;
    })}
  </Box>;
}
