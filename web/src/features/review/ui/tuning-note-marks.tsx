import { Box } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useRef, useState } from 'react';
import type { ReviewPoint } from '#lib/output/review/models/review-threads.ts';
import { colors } from '#web/shared/ui/theme.stylex.ts';
import { ReviewDrawStrip } from './review-draw-strip.tsx';
import { drawReviewMarks, reviewTokenColorOf } from './review-mark-paint.ts';
import type { ReviewDraft } from './use-review-draft.ts';
import type { ReviewDrawTool } from './use-review-stage-hotkeys.ts';
import { useReviewStagePointer } from './use-review-stage-pointer.ts';

const styles = stylex.create({
  layer: { position: 'absolute', inset: 0, pointerEvents: 'none' },
  drawing: { pointerEvents: 'auto', touchAction: 'none', cursor: 'crosshair' },
  canvas: { width: '100%', height: '100%' },
});

/** The ordinary review stroke tools, attached to the pane and snapshot where this note started. */
export function TuningNoteMarks({ draft, point, drawing, done }: { draft: ReviewDraft; point?: ReviewPoint; drawing: boolean; done: () => void }) {
  const { ref, width, height } = useElementSize();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<ReviewDrawTool>('arrow'), [picked, pick] = useState<number | null>(null);
  const { handlers, live } = useReviewStagePointer(draft, drawing, () => {}, tool, { pannable: false, panBy: () => {} }, pick);
  const w = Math.round(width * devicePixelRatio), h = Math.round(height * devicePixelRatio);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    drawReviewMarks(ctx, { point, marks: live ? [...draft.marks, live] : draft.marks }, { w, h },
      { color: reviewTokenColorOf(colors.cobalt), halo: reviewTokenColorOf(colors.ground), ring: 6 * devicePixelRatio, width: 2 * devicePixelRatio });
  }, [point, draft.marks, live, w, h]);
  return <Box ref={ref} {...stylex.props(styles.layer, drawing && styles.drawing)}>
    <canvas ref={canvas} width={w} height={h} {...handlers} {...stylex.props(styles.canvas)} />
    {drawing && <ReviewDrawStrip frame={{ left: 0, top: 0, width, height }} tool={tool} onTool={setTool} selected={picked !== null}
      onDone={done} onClear={draft.marks.length ? draft.clearMarks : undefined}
      onDelete={draft.marks.length ? () => { draft.removeMark(picked ?? draft.marks.length - 1); pick(null); } : undefined} />}
  </Box>;
}
