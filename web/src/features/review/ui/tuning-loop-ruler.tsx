import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useStudioHotkeys } from '#web/shared/ui/studio-keymap.ts';
import { Repeat2 } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from 'react';
import { reviewRulerTicks, reviewTimelineFrameAt, reviewTimelineFramePx, reviewTimelineXOf, type ReviewTimelineView } from '#lib/output/review/models/review-timeline-geometry.ts';
import { laneStyles as s } from './tuning-lane-styles.ts';
import { boundedLoop, markedLoop, type TuningLoop } from './tuning-loop.ts';
import { tuningTime } from './tuning-time.ts';
import type { useTuningTransport } from './use-tuning-transport.ts';

type Props = {
  view: ReviewTimelineView; fps: number; transport: ReturnType<typeof useTuningTransport>; motion?: boolean; dragging: boolean;
  attach: (node: HTMLElement | null) => void; holdView: (view: ReviewTimelineView | null) => void;
};
type Drag = { id: number; at: number; x: number; mode: 'scrub' | 'mark' | 'from' | 'end'; initial: TuningLoop };

/** The ruler owns the playhead. The lane below it owns the loop. Both use the scale captured at press. */
export function TuningLoopRuler({ view, fps, transport, attach, holdView, motion, dragging }: Props) {
  const held = useRef<Drag | null>(null);
  const [drawing, draw] = useState<TuningLoop | null>(null);
  const marks = drawing ?? transport.region;
  const x = (f: number) => reviewTimelineXOf(view, f);
  function frameAt(e: PointerEvent<HTMLElement>) {
    return reviewTimelineFrameAt(view, e.clientX - e.currentTarget.getBoundingClientRect().left);
  }
  function loopAt(e: PointerEvent<HTMLElement>, drag: Drag) {
    if (drag.mode === 'from' || drag.mode === 'end') {
      const shift = Math.round((e.clientX - drag.x) / reviewTimelineFramePx(view));
      return boundedLoop(markedLoop(drag.initial, drag.mode, drag.initial[drag.mode] + shift), view.durationInFrames);
    }
    const at = frameAt(e);
    return {from: Math.min(drag.at, at), end: Math.max(drag.at, at)};
  }
  function press(e: PointerEvent<HTMLElement>, mode: Drag['mode']) {
    if (e.button !== 0 || held.current) return;
    const edge = e.target instanceof Element ? e.target.closest('button')?.dataset.edge : undefined;
    if (mode === 'mark' && (edge === 'from' || edge === 'end')) mode = edge;
    const drag = { id: e.pointerId, x: e.clientX, at: frameAt(e), initial: marks, mode };
    held.current = drag;
    holdView(view);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (mode === 'scrub') transport.beginScrub(drag.at);
    else draw(loopAt(e, drag));
  }
  function release() {
    held.current = null;
    draw(null);
    holdView(null);
  }
  function cancel() {
    if (!held.current) return;
    if (held.current.mode === 'scrub') transport.cancelScrub();
    release();
  }
  useStudioHotkeys(dragging ? [{hotkey: 'Escape', callback: cancel, options: {
    escapeLayer: 'gesture', meta: {group: 'timeline', name: 'Cancel timeline drag'},
  }}] : []);
  const endOnUnmount = useEffectEvent(() => {
    if (held.current?.mode === 'scrub') transport.cancelScrub();
  });
  useEffect(() => () => endOnUnmount(), []);
  const handlers = {
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const drag = held.current;
      if (drag?.id !== e.pointerId) return;
      if (drag.mode === 'scrub') transport.scrubTo(frameAt(e));
      else draw(loopAt(e, drag));
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const drag = held.current;
      if (drag?.id !== e.pointerId) return;
      if (drag.mode === 'scrub') transport.endScrub(frameAt(e));
      else transport.setRegion(loopAt(e, drag));
      release();
    },
    onLostPointerCapture: cancel, onPointerCancel: cancel,
  };
  const ticks = reviewRulerTicks(view, {fps, beats: []});
  return <>
    <Box {...stylex.props(s.row)}>
      <Box fz="sm" {...stylex.props(s.count)}>Playhead</Box>
      <Box ref={attach} data-studio-playhead role="slider" tabIndex={0} aria-label="Playhead" aria-valuemin={0} aria-valuemax={view.durationInFrames - 1}
        aria-valuenow={transport.frame} aria-valuetext={tuningTime(transport.frame, fps)} title="Click or drag to scrub"
        onPointerDown={e => press(e, 'scrub')} {...handlers} {...stylex.props(s.loopRuler)}>
        {ticks.map(tick => <Box component="span" fz="xs" key={tick.frame} {...stylex.props(s.rulerTick, s.at(`${tick.x}px`))}>{tuningTime(tick.frame, fps)}</Box>)}
        <Box {...stylex.props(s.playhead, s.at(`${x(transport.frame)}px`))}/>
        <Box {...stylex.props(s.headFlag, s.at(`${x(transport.frame)}px`))}/>
      </Box>
    </Box>
    <Box {...stylex.props(s.row)}>
      <Box {...stylex.props(s.loopLabel)}>
        <UnstyledButton aria-label={transport.looping ? 'Turn off loop playback' : 'Play loop'} aria-pressed={transport.looping}
          disabled={!motion} title="Play the marked range on repeat (/)" onClick={transport.toggleLoop}
          {...stylex.props(s.loopButton, transport.looping && s.toggled)}>
          <Repeat2 size={15}/> {transport.looping ? 'Loop on' : 'Play loop'}
        </UnstyledButton>
      </Box>
      <Box role="group" aria-label="Loop range" title="Drag to mark a loop, or drag its ends" onPointerDown={e => press(e, 'mark')}
        {...handlers} {...stylex.props(s.loopStrip)}>
        <Box {...stylex.props(s.rangeBand, s.span(`${x(marks.from)}px`, `${x(marks.end + 1) - x(marks.from)}px`))} />
        {(['from','end'] as const).map(edge => {
          const position = x(marks[edge] + Number(edge === 'end'));
          if (position < 0 || position > view.width) return null;
          return <UnstyledButton key={edge} data-edge={edge} role="slider" aria-label={edge === 'from' ? 'Loop in' : 'Loop out'}
            aria-valuemin={0} aria-valuemax={view.durationInFrames - 1} aria-valuenow={marks[edge]} aria-valuetext={tuningTime(marks[edge], fps)}
            title={`${edge === 'from' ? 'Loop in' : 'Loop out'} · ${tuningTime(marks[edge], fps)}`}
            onKeyDown={e => {
              const step = e.shiftKey ? 10 : 1;
              const frames: Record<string, number> = {
                ArrowLeft: marks[edge] - step, ArrowRight: marks[edge] + step, Home: 0, End: view.durationInFrames - 1,
              };
              if (!(e.key in frames)) return;
              e.preventDefault(); e.stopPropagation();
              transport.setRegion(boundedLoop(markedLoop(marks, edge, frames[e.key]), view.durationInFrames));
            }}
            {...stylex.props(s.loopHandle, edge === 'end' && s.loopOut, s.at(`${Math.min(view.width - 6, Math.max(6, position))}px`))}
          >{edge === 'from' ? '［' : '］'}</UnstyledButton>;
        })}
        <Box {...stylex.props(s.playhead, s.at(`${x(transport.frame)}px`))}/>
      </Box>
    </Box>
  </>;
}
