import type { ResolvedTuning, TuningKnob, TuningPoint, TuningRect } from '#lib/platform/tuning/models/tuning.ts';

/** Named placements in authored order. Last-painted projected placements win an overlap. */
export const tuningTargetIds = (knobs: readonly TuningKnob[]) =>
  [...new Set(knobs.flatMap(knob => knob.placements.flatMap(p => p.target ? [p.target] : [])))];

export function tuningTargetName(id: string, names?: Readonly<Record<string, string>>) {
  const words = id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.-]+/g, ' ');
  return names?.[id] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

/** DOM bindings annotate a painted element with data-tuning-target. Each overlay measures only its own pane. */
export function tuningPictureRect(
  overlay: HTMLElement | null, resolved: Pick<ResolvedTuning<never>, 'region'>, target: string, frame: number,
): TuningRect | null {
  if (!overlay) return resolved.region(target, frame);
  const name = CSS.escape(target);
  const node = overlay?.parentElement?.querySelector(`[data-tuning-target="${name}"], [data-motion="${name}"]`);
  if (!node) return resolved.region(target, frame);
  if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
  const box = overlay.getBoundingClientRect(), painted = node.getBoundingClientRect();
  if (!(box.width && box.height && painted.width && painted.height)) return null;
  const x = (painted.left - box.left) / box.width, y = (painted.top - box.top) / box.height;
  const width = painted.width / box.width, height = painted.height / box.height;
  return x < 1 && y < 1 && x + width > 0 && y + height > 0 ? { x, y, width, height } : null;
}

export function tuningPointerPoint(box: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>, clientX: number, clientY: number): TuningPoint {
  return { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height };
}

/** The DOM reports paint order. Pure projections use the reverse of the author's placement order. */
export function tuningHitsAt(point: TuningPoint, ids: readonly string[], rect: (id: string) => TuningRect | null, front: readonly string[]) {
  if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return [];
  const hits = ids.toReversed().filter(id => {
    const r = rect(id);
    return r && point.x >= r.x && point.x <= r.x + r.width && point.y >= r.y && point.y <= r.y + r.height;
  });
  return [...new Set([...front.filter(id => hits.includes(id)), ...hits])];
}

export function tuningPictureHits(element: HTMLElement, ids: readonly string[], resolved: Pick<ResolvedTuning<never>, 'region'>,
  frame: number, clientX: number, clientY: number) {
  const point = tuningPointerPoint(element.getBoundingClientRect(), clientX, clientY);
  const dom = document.elementsFromPoint(clientX, clientY)
    .filter(node => element.parentElement?.contains(node))
    .map(node => node.closest('[data-tuning-target], [data-motion]'))
    .map(node => node?.getAttribute('data-tuning-target') ?? node?.getAttribute('data-motion'))
    .filter((id): id is string => !!id);
  return { point, hits: tuningHitsAt(point, ids, id => tuningPictureRect(element, resolved, id, frame), dom) };
}

/** Keep the name on the visible part of a panned media box. A large target may fill the entire viewport. */
export function tuningLabelAnchor(rect: TuningRect, root: HTMLElement | null, panned: boolean) {
  const media = root?.getBoundingClientRect();
  if (!root || !media?.height || !media.width) return { x: rect.x, y: rect.y, below: false };
  let left = media.left, right = media.right, top = media.top, bottom = media.bottom;
  for (let p = panned ? root.parentElement : null; p; p = p.parentElement) {
    const style = getComputedStyle(p);
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
    const box = p.getBoundingClientRect();
    if (style.overflowX !== 'visible') { left = Math.max(left, box.left); right = Math.min(right, box.right); }
    if (style.overflowY !== 'visible') { top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom); }
  }
  const targetTop = media.top + rect.y * media.height, targetEnd = targetTop + rect.height * media.height;
  const below = targetTop < top + 25;
  const edge = below ? Math.min(targetEnd, bottom - 26) : targetTop;
  const x = Math.max(left + 2, Math.min(media.left + rect.x * media.width, right - 113));
  return { x: (x - media.left) / media.width, y: (Math.max(top, Math.min(bottom, edge)) - media.top) / media.height, below };
}
