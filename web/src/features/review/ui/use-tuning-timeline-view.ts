import { useEffect, useEffectEvent, useState } from 'react';
import {
  reviewTimelineCenteredOn, reviewTimelineFit, reviewTimelineResized, reviewTimelineScrolledBy,
  reviewTimelineShowing, reviewTimelineVisibleFrames, reviewTimelineXOf, reviewTimelineZoomedAt, type ReviewTimelineView,
} from '#lib/output/review/models/review-timeline-geometry.ts';
import type { TuningLoop } from './tuning-loop.ts';

/** A timeline that follows the selected moment until the director chooses a different scale. */
export function useTuningTimelineView(frames: number, scope: string, focus: TuningLoop, loop: TuningLoop, frame: number, follow: boolean, selection = focus) {
  const [axis, attachAxis] = useState<HTMLElement | null>(null);
  const [surface, attachSurface] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(1);
  const [choice, choose] = useState<{ scope: string; view: ReviewTimelineView | 'whole' | 'loop' | 'selection'; panned?: boolean } | null>(null);
  const fitted = reviewTimelineFit(frames, width);
  const chosen = choice?.scope === scope ? choice.view : undefined;
  const ranges = {loop, selection};
  const range = chosen === 'loop' || chosen === 'selection' ? ranges[chosen] : focus;
  const size = Math.max(1, range.end - range.from + 1);
  const framed = reviewTimelineCenteredOn(reviewTimelineZoomedAt(fitted, frames / (size * 1.12), 0), range.from + size / 2);
  let view = chosen === 'whole' ? fitted : framed;
  if (typeof chosen === 'object') view = reviewTimelineResized({ ...chosen, durationInFrames: frames,
    zoom: Math.max(1, frames / reviewTimelineVisibleFrames(chosen)) }, width);
  function zoom(factor: number, x?: number) {
    const at = reviewTimelineXOf(view, frame);
    const pivot = x ?? (at >= 0 && at < width ? at : width / 2);
    choose({ scope, view: reviewTimelineZoomedAt(view, view.zoom * factor, pivot) });
  }
  const panned = choice?.scope === scope && choice.panned;
  if (follow && !panned && view.zoom > 1) {
    const next = reviewTimelineShowing(view, frame);
    if (Math.abs(next.start - view.start) > .01) choose({scope, view: next});
  }
  const wheel = useEffectEvent((e: WheelEvent) => {
    if (!axis) return;
    const x = Math.max(0, Math.min(width, e.clientX - axis.getBoundingClientRect().left));
    const unit = [1, 16, width][e.deltaMode] ?? 1;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      zoom(Math.exp(-e.deltaY * unit * .004), x);
      return;
    }
    const pan = e.deltaX || (e.shiftKey ? e.deltaY : 0);
    if (view.zoom > 1 && pan) {
      e.preventDefault();
      choose({scope, panned: true, view: reviewTimelineScrolledBy(view, pan * unit)});
    }
  });
  useEffect(() => {
    if (!axis) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(1, entry.contentRect.width)));
    observer.observe(axis);
    return () => observer.disconnect();
  }, [axis]);
  useEffect(() => {
    if (!surface) return undefined;
    const onWheel = (e: WheelEvent) => wheel(e);
    surface.addEventListener('wheel', onWheel, { passive: false });
    return () => surface.removeEventListener('wheel', onWheel);
  }, [surface]);
  return {
    view, attachAxis, attachSurface, zoom,
    fit: (mode: 'whole' | 'loop' | 'selection') => choose({ scope, view: mode }),
    pan: (start: number) => choose({ scope, panned: true, view: reviewTimelineCenteredOn(view, start + reviewTimelineVisibleFrames(view) / 2) }),
  };
}
