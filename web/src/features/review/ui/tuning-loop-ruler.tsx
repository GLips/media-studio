import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useRef, useState, type PointerEvent } from 'react';
import { reviewRulerTicks, reviewTimelineFrameAt, reviewTimelineFramePx, reviewTimelineXOf, type ReviewTimelineView } from '#lib/output/review/models/review-timeline-geometry.ts';
import { laneStyles as s } from './tuning-lane-styles.ts';
import { boundedLoop, markedLoop, type TuningLoop } from './tuning-loop.ts';
import { tuningTime } from './tuning-time.ts';
import type { useTuningTransport } from './use-tuning-transport.ts';

type Props = {
  view: ReviewTimelineView; fps: number; transport: ReturnType<typeof useTuningTransport>;
  attach: (node: HTMLElement | null) => void;
};
type Sketch = { id: number; at: number; x: number; framePx: number; edge?: 'from' | 'end'; initial: TuningLoop };

export function TuningLoopRuler({ view, fps, transport, attach }: Props) {
  const held = useRef<Sketch | null>(null);
  const [drawing, draw] = useState<TuningLoop | null>(null);
  const marks = drawing ?? transport.region;
  function frameAt(e: PointerEvent<HTMLElement>) {
    return reviewTimelineFrameAt(view, e.clientX - e.currentTarget.getBoundingClientRect().left);
  }
  function candidate(e: PointerEvent<HTMLElement>, drag: Sketch) {
    const at = frameAt(e);
    if (drag.edge) {
      const shift = Math.round((e.clientX - drag.x) / drag.framePx);
      return boundedLoop(markedLoop(drag.initial, drag.edge, drag.initial[drag.edge] + shift), view.durationInFrames);
    }
    if (Math.abs(e.clientX - drag.x) < 4) return null;
    return { from: Math.min(drag.at, at), end: Math.max(drag.at, at) };
  }
  const stop = () => { held.current = null; draw(null); };
  const x = (f: number) => reviewTimelineXOf(view, f);
  const ticks = reviewRulerTicks(view, {fps, beats: []});
  return <Box {...stylex.props(s.row)}>
    <Box><Box fz="sm">Loop range</Box><Box fz="xs" {...stylex.props(s.count)}>Drag to mark</Box></Box>
    <Box ref={attach} aria-label="Loop ruler" title="Click to seek. Drag to mark a loop, or move its ends."
      onPointerDown={e => {
        if (e.button !== 0 || held.current) return;
        const edge = e.target instanceof Element ? e.target.closest('button')?.dataset.edge : undefined;
        held.current = { id: e.pointerId, x: e.clientX, at: frameAt(e), framePx: reviewTimelineFramePx(view), initial: marks, edge: edge === 'from' || edge === 'end' ? edge : undefined };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        const drag = held.current;
        if (drag?.id === e.pointerId) draw(candidate(e, drag));
      }}
      onPointerUp={e => {
        const drag = held.current;
        if (drag?.id !== e.pointerId) return;
        const range = candidate(e, drag);
        stop();
        if (range) transport.setRegion(range);
        else transport.seek(frameAt(e));
      }} onLostPointerCapture={stop} onPointerCancel={stop} {...stylex.props(s.loopRuler)}>
      <Box {...stylex.props(s.rangeBand, s.span(`${x(marks.from)}px`, `${x(marks.end + 1) - x(marks.from)}px`))} />
      {ticks.map(tick => <Box component="span" fz="xs" key={tick.frame} {...stylex.props(s.rulerTick, s.at(`${tick.x}px`))}>{tuningTime(tick.frame, fps)}</Box>)}
      {(['from','end'] as const).map(edge => {
        const position = x(marks[edge] + Number(edge === 'end'));
        if (position < 0 || position > view.width) return null;
        return <UnstyledButton key={edge} data-edge={edge} role="slider" aria-label={edge === 'from' ? 'Loop in' : 'Loop out'}
          aria-valuemin={0} aria-valuemax={view.durationInFrames - 1} aria-valuenow={marks[edge]} aria-valuetext={tuningTime(marks[edge], fps)}
          title={`${edge === 'from' ? 'Loop in' : 'Loop out'} · ${tuningTime(marks[edge], fps)}`}
          onKeyDown={e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault(); e.stopPropagation();
            const step = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? Math.round(fps) : 1);
            transport.setRegion(boundedLoop(markedLoop(marks, edge, marks[edge] + step), view.durationInFrames));
          }}
          {...stylex.props(s.loopHandle, edge === 'end' && s.loopOut, s.at(`${Math.min(view.width - 6, Math.max(6, position))}px`))}
        >{edge === 'from' ? '［' : '］'}</UnstyledButton>;
      })}
      <Box {...stylex.props(s.playhead, s.at(`${x(transport.frame)}px`))} />
    </Box>
  </Box>;
}
