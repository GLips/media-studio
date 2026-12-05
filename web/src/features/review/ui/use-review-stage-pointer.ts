import { useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { moveReviewMark, reviewMarkIndexAt, reviewMarkOf, reviewUnitPoint } from '#lib/output/review/models/review-marks.ts';
import type { ReviewMark, ReviewPoint } from '#lib/output/review/models/review-threads.ts';
import type { ReviewDraft } from './use-review-draft.ts';
import type { ReviewDrawTool } from './use-review-stage-hotkeys.ts';

/** How far, in CSS pixels, a press may travel and still be a click that pins rather than a drag that pans. */
const REVIEW_PRESS_SLOP = 3;
/** How near a stroke, in CSS pixels, the select tool's press must land to pick it up. */
const REVIEW_SELECT_REACH = 10;

type ReviewStageGesture =
  | { kind: 'press'; x: number; y: number }
  | { kind: 'pan'; x: number; y: number }
  | { kind: 'draw'; start: ReviewPoint; points: ReviewPoint[] }
  | { kind: 'move'; index: number; start: ReviewPoint; mark: ReviewMark };

/** Where a pointer is on the frame box it's over, in 0–1 frame units. */
function reviewStagePointOf(e: PointerEvent<HTMLElement>) {
  const box = e.currentTarget.getBoundingClientRect();
  return reviewUnitPoint((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
}

type ReviewStagePanning = { readonly pannable: boolean; readonly panBy: (dx: number, dy: number) => void };

/**
 * The frame box's pointer: on the stage a click pins the draft and, at 1:1, a drag or the wheel pans; in draw mode a
 * drag strokes with the tool, or with `select` picks the stroke under it (`onSelect`) and drags it along. Answers the
 * stroke being dragged out, for the marks layer to draw.
 */
export function useReviewStagePointer(draft: ReviewDraft, drawing: boolean, pin: (point?: ReviewPoint) => void, tool: ReviewDrawTool, zoom: ReviewStagePanning, onSelect: (index: number | null) => void) {
  const [live, setLive] = useState<ReviewMark | null>(null);
  const [panning, setPanning] = useState(false);
  const gesture = useRef<ReviewStageGesture | null>(null);
  const end = () => {
    gesture.current = null;
    setLive(null);
    setPanning(false);
  };
  return {
    live,
    panning,
    handlers: {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        if (!drawing) {
          gesture.current = { kind: 'press', x: e.clientX, y: e.clientY };
          return;
        }
        const start = reviewStagePointOf(e);
        if (tool === 'select') {
          const box = e.currentTarget.getBoundingClientRect();
          const index = reviewMarkIndexAt(draft.marks, start, { w: box.width, h: box.height }, REVIEW_SELECT_REACH);
          onSelect(index < 0 ? null : index);
          if (index >= 0) gesture.current = { kind: 'move', index, start, mark: draft.marks[index] };
          return;
        }
        if (!draft.isOpen) pin();
        gesture.current = { kind: 'draw', start, points: [start] };
      },
      onPointerMove(e: PointerEvent<HTMLElement>) {
        const g = gesture.current;
        if (!g) return;
        if (g.kind === 'move') {
          const at = reviewStagePointOf(e);
          draft.replaceMark(g.index, moveReviewMark(g.mark, at.x - g.start.x, at.y - g.start.y));
          return;
        }
        if (g.kind === 'draw') {
          // A draw gesture only starts on a drawing tool; the check narrows `tool` for reviewMarkOf.
          if (tool === 'select') return;
          const at = reviewStagePointOf(e);
          g.points.push(at);
          setLive(tool === 'path' ? { kind: 'path', points: [...g.points] } : reviewMarkOf(tool, g.start, at, g.points));
          return;
        }
        if (g.kind === 'press' && (!zoom.pannable || Math.hypot(e.clientX - g.x, e.clientY - g.y) <= REVIEW_PRESS_SLOP)) return;
        zoom.panBy(e.clientX - g.x, e.clientY - g.y);
        gesture.current = { kind: 'pan', x: e.clientX, y: e.clientY };
        setPanning(true);
      },
      onPointerUp(e: PointerEvent<HTMLElement>) {
        const g = gesture.current;
        if (g?.kind === 'press') pin(reviewStagePointOf(e));
        if (g?.kind === 'draw' && tool !== 'select') {
          const mark = reviewMarkOf(tool, g.start, reviewStagePointOf(e), g.points);
          if (mark) draft.addMark(mark);
        }
        end();
      },
      onPointerCancel: end,
      onWheel(e: WheelEvent<HTMLElement>) {
        if (zoom.pannable) zoom.panBy(-e.deltaX, -e.deltaY);
      },
    },
  };
}
