import { Box, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { ChevronRight } from 'lucide-react';
import type { TuningResolvedLane } from '#lib/platform/tuning/models/tuning.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

/** Keep the scope of a shared field and the jump to its next visible run together. */
export function TuningAppearances({ intervals, frame, seek }: {
  intervals: TuningResolvedLane['intervals']; frame: number; seek?: (frame: number) => void;
}) {
  const runs: { from: number; end: number }[] = [];
  for (const span of intervals.toSorted((a, b) => a.from - b.from)) {
    const last = runs.at(-1);
    if (last && span.from <= last.end) last.end = Math.max(last.end, span.end);
    else if (span.end > span.from) runs.push({ ...span });
  }
  if (runs.length < 2) return null;
  const next = runs.find(run => run.from > frame) ?? runs[0];
  const visible = runs.some(run => run.from <= frame && frame < run.end);
  return <Box {...stylex.props(s.group)}>
    <Text size="xs" role="status">{runs.length === 2 ? 'Both appearances' : `All ${runs.length} appearances`}{visible ? '' : ' · Off screen'}</Text>
    {seek && <UnstyledButton {...stylex.props(s.button)} onClick={() => seek(next.from)}>Next appearance <ChevronRight size={12} /></UnstyledButton>}
  </Box>;
}
