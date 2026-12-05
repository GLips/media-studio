import { Box } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useRef, type PointerEvent } from 'react';
import { reviewTimelineVisibleFrames, type ReviewTimelineView } from '#lib/output/review/models/review-timeline-geometry.ts';
import { laneStyles as s } from './tuning-lane-styles.ts';
import { tuningTime } from './tuning-time.ts';

/** The window in the overview is the same fraction of the piece as the visible timeline. Drag it to pan. */
export function TuningTimelineOverview({ view, fps, pan }: { view: ReviewTimelineView; fps: number; pan: (start: number) => void }) {
  const held = useRef<{ id: number; offset: number } | null>(null);
  const frames = view.durationInFrames, span = reviewTimelineVisibleFrames(view);
  const frameAt = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return (e.clientX - box.left) * frames / box.width;
  };
  return <Box {...stylex.props(s.row, s.overviewRow)}>
    <Box fz="xs" {...stylex.props(s.count)}>Visible range</Box>
    <Box role="slider" tabIndex={0} aria-label="Pan timeline view" aria-valuemin={0} aria-valuemax={Math.ceil(frames - span)}
      aria-valuenow={Math.round(view.start)} aria-valuetext={`${tuningTime(view.start, fps)} to ${tuningTime(view.start + span, fps)}`}
      title="Drag the window to pan across the video" {...stylex.props(s.overview)}
      onPointerDown={e => {
        if (e.button !== 0 || held.current) return;
        const at = frameAt(e);
        const offset = at >= view.start && at < view.start + span ? at - view.start : span / 2;
        held.current = {id: e.pointerId, offset};
        e.currentTarget.setPointerCapture(e.pointerId);
        pan(at - offset);
      }}
      onPointerMove={e => { if (held.current?.id === e.pointerId) pan(frameAt(e) - held.current.offset); }}
      onLostPointerCapture={() => { held.current = null; }}
      onKeyDown={e => {
        const step = Math.max(1, span / 10);
        const positions: Record<string, number> = {
          ArrowLeft: view.start - step, ArrowRight: view.start + step, PageUp: view.start - span, PageDown: view.start + span,
          Home: 0, End: frames - span,
        };
        if (!(e.key in positions)) return;
        e.stopPropagation(); e.preventDefault(); pan(positions[e.key]);
      }}>
      <Box {...stylex.props(s.viewport, s.span(`${100 * view.start / frames}%`, `${100 * span / frames}%`))}/>
    </Box>
  </Box>;
}
