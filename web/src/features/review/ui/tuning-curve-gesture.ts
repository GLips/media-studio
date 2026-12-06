import { useRef, type MouseEvent, type PointerEvent } from 'react';
import { reviewTimelineFrameAt, type ReviewTimelineView } from '#lib/output/review/models/review-timeline-geometry.ts';
import type { BoundProperty } from '#lib/platform/tuning/models/move-property.ts';
import type { TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { TuningLanesProps } from './tuning-lane-clock.ts';

export function curveValue(value: number, delta: number, min: number, max: number, step?: number) {
  const raw = value + delta * (max-min);
  const snapped = step ? min + Math.round((raw-min)/step) * step : raw;
  return Math.max(min, Math.min(max, Number(snapped.toPrecision(14))));
}

/** Dragging the curve makes a point on the exposure that was grabbed. A click only seeks. */
export function useTuningCurveGesture(dock: TuningLanesProps, view: ReviewTimelineView, id: string, track?: BoundProperty) {
  const skipClick = useRef(false);
  const press = useRef<{pointer: number; y: number; sample: (dy: number) => TuningValues; frame: number; id: string; moved: boolean} | null>(null);

  function preview(event: PointerEvent<HTMLDivElement>): TuningValues | undefined {
    const drag = press.current;
    if (!drag || drag.pointer !== event.pointerId) return undefined;
    const dy = drag.y - event.clientY;
    if (!drag.moved) {
      if (Math.abs(dy) < 3) return undefined;
      drag.moved = true;
      dock.onSelect(drag.id);
      dock.onBegin(drag.id);
    }
    const values = drag.sample(dy);
    dock.onPreview(values, drag.frame);
    return values;
  }

  function cancel() {
    const drag = press.current;
    press.current = null;
    if (drag?.moved) dock.onCancel();
  }

  return {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      skipClick.current = false;
      if (dock.disabled || event.button !== 0 || !event.isPrimary || !track) return;
      const { min, max, step } = track;
      if (min === undefined || max === undefined || min === max) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const at = reviewTimelineFrameAt(view, event.clientX-rect.left);
      if (!rect.height || at < track.from || at >= track.end) return;
      const value = track.sample(at);
      if (typeof value !== 'number') return;
      const frame = track.clock.toFrame(track.clock.toLocal(at));
      press.current = { pointer:event.pointerId, y:event.clientY, frame, id:track.id, moved:false,
        sample: dy => track.key(frame, curveValue(value, dy/rect.height, min, max, step)) };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: preview,
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const drag = press.current;
      if (!drag || drag.pointer !== event.pointerId) return;
      const values = preview(event);
      press.current = null;
      if (values) { skipClick.current = true; dock.onLand(values, drag.id); }
    },
    onClick(event: MouseEvent<HTMLDivElement>) {
      if (skipClick.current) { skipClick.current = false; return; }
      dock.onSelect(id);
      dock.onSeek(reviewTimelineFrameAt(view, event.clientX-event.currentTarget.getBoundingClientRect().left));
    },
    onLostPointerCapture: cancel,
    onPointerCancel: cancel,
  };
}
