import { UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useRef } from 'react';
import { reviewTimelineFramePx, reviewTimelineXOf, type ReviewTimelineView } from '#lib/output/review/models/review-timeline-geometry.ts';
import type { TuningJson, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { TuningLanesProps } from './tuning-lane-clock.ts';
import { laneStyles as s } from './tuning-lane-styles.ts';

type Edit = {frame: number; value: TuningJson};
type Move = (absoluteFrame: number, verticalFraction: number) => Edit;
type Props = {
  dock: TuningLanesProps; view: ReviewTimelineView; id: string; label: string; frame: number;
  text: string; end?: number; top?: number; move?: Move; stepFrame?: (direction: number) => number; nudgeValue?: number; remove?: () => TuningJson;
};

/** Capture the original binding and pointer offset. All preview frames belong to one landing. */
export function TuningTrackMark({dock, view, id, label, text, frame, end, top, move, stepFrame, nudgeValue, remove}: Props) {
  const drag = useRef<{x: number; y: number; height: number; scale: number; start: number; move: Move;
    values: TuningValues; last?: TuningValues} | null>(null);
  const left = reviewTimelineXOf(view,frame);
  const cancel = () => {
    if (drag.current) {drag.current = null; dock.onCancel();}
  };
  function update(x: number, y: number) {
    const d = drag.current;
    if (!d || (x === d.x && y === d.y && !d.last)) return;
    const edit = d.move(d.start + Math.round((x-d.x)/d.scale), (d.y-y)/d.height);
    d.last = {...d.values,[id]:edit.value};
    dock.onPreview(d.last, edit.frame);
  }
  return <UnstyledButton title={remove ? label+' · Drag to adjust. Press Delete to remove this point.' : label} aria-label={label}
    aria-keyshortcuts={remove ? 'Delete Backspace' : undefined} disabled={dock.disabled} fz="xs"
    {...stylex.props(end === undefined ? s.trackKey : s.stripMark, top === undefined ? s.at(left+'px') : s.place(left+'px',top+'%'),
      end !== undefined && s.span(left+'px', (end-frame)*reviewTimelineFramePx(view)+'px'))}
    onClick={e => {e.stopPropagation(); if (e.detail === 0) {dock.onSelect(id); dock.onSeek(frame);}}}
    onDoubleClick={e => e.stopPropagation()}
    onPointerDown={e => {
      e.stopPropagation();
      if (e.button !== 0) return;
      dock.onSelect(id); dock.onSeek(frame);
      if (!move) return;
      e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId);
      const height = e.currentTarget.parentElement?.getBoundingClientRect().height ?? 1;
      drag.current = {x: e.clientX, y: e.clientY, height, scale: reviewTimelineFramePx(view), start: frame, move, values: dock.values};
      dock.onBegin(id);
    }}
    onPointerMove={e => update(e.clientX, e.clientY)}
    onPointerUp={e => {
      update(e.clientX, e.clientY);
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      if (d.last) dock.onLand(d.last,id); else dock.onCancel();
    }}
    onLostPointerCapture={cancel} onPointerCancel={cancel}
    onKeyDown={e => {
      if (e.key === 'Escape' && drag.current) {e.stopPropagation(); cancel();}
      if (remove && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.stopPropagation(); e.preventDefault();
        const values = {...dock.values,[id]:remove()};
        dock.onBegin(id); dock.onPreview(values,frame); dock.onLand(values,id);
        return;
      }
      const vertical = (Number(e.key === 'ArrowUp') - Number(e.key === 'ArrowDown')) * (nudgeValue ?? 0);
      const direction = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
      if ((!direction && !vertical) || !move) return;
      e.stopPropagation(); e.preventDefault();
      const edit = move(stepFrame ? stepFrame(direction) : frame + direction, vertical), values = {...dock.values,[id]:edit.value};
      dock.onBegin(id); dock.onPreview(values,edit.frame); dock.onLand(values,id);
    }}>{text}</UnstyledButton>;
}
