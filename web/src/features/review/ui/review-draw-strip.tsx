import { Box, Text } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { Check, Circle, Delete, MousePointer2, MoveUpRight, Pencil, Trash2 } from 'lucide-react';
import { IconButton } from '#web/shared/ui/icon-button.tsx';
import { colors, radius, spacing } from '#web/shared/ui/theme.stylex.ts';
import type { ReviewDrawTool } from './use-review-stage-hotkeys.ts';
import type { ReviewStageRect } from './use-review-stage-zoom.ts';

/** The strip's height: a 28px icon button, 2px padding each side and a 1px border. */
const REVIEW_DRAW_STRIP_PX = 34;
/** Its inset from the frame's top edge when it has to sit on the picture. */
const REVIEW_DRAW_STRIP_INSET_PX = 8;

const styles = stylex.create({
  strip: {
    position: 'absolute', zIndex: 1, display: 'flex', alignItems: 'center', gap: spacing.hairline, padding: spacing.hairline,
    transform: 'translateX(-50%)', backgroundColor: colors.panel, borderRadius: radius.control,
    borderWidth: '1px', borderStyle: 'solid', borderColor: colors.cobalt,
  },
  rule: { width: '1px', alignSelf: 'stretch', marginInline: spacing.hairline, backgroundColor: colors.line, flexShrink: 0 },
  caption: { paddingInline: spacing.tight, color: colors.dim, whiteSpace: 'nowrap' },
  at: (left: number, top: number) => ({ left: `${left}px`, top: `${top}px` }),
});

/** What each tool does, said beside the strip so the tools explain themselves without a hover. */
const REVIEW_DRAW_CAPTIONS: Readonly<Record<ReviewDrawTool, string>> = {
  select: 'Click a stroke to pick it, drag to move it',
  arrow: 'Drag from what moves to where it goes',
  ellipse: 'Drag a circle round it',
  path: 'Drag to draw a line: a pose, a path',
};

/** Centred over the frame: in the top letterbox when it has room, so it covers none of the picture, else just inside. */
function reviewDrawStripPlaceOf(frame: ReviewStageRect | undefined): { left: number; top: number } {
  if (!frame) return { left: 0, top: REVIEW_DRAW_STRIP_INSET_PX };
  const left = frame.left + frame.width / 2;
  if (frame.top >= REVIEW_DRAW_STRIP_PX + 4) return { left, top: (frame.top - REVIEW_DRAW_STRIP_PX) / 2 };
  return { left, top: frame.top + REVIEW_DRAW_STRIP_INSET_PX };
}

type ReviewDrawStripProps = {
  readonly tool: ReviewDrawTool;
  readonly onTool: (tool: ReviewDrawTool) => void;
  /** Whether a stroke is picked, which delete takes instead of the last. */
  readonly selected: boolean;
  /** Takes the picked stroke back, else the last; off when there's none. */
  readonly onDelete?: () => void;
  /** Takes every stroke back; off when there's none. */
  readonly onClear?: () => void;
  /** Back to the stage, the strokes kept on the draft. */
  readonly onDone: () => void;
  /** The frame's box on the stage, which the strip centres over. */
  readonly frame: ReviewStageRect | undefined;
};

/**
 * `⌖ ↗ ○ ✎ │ ⌫ 🗑 │ ✓  what the tool does` over the frame while drawing: the tool a drag uses, the picked or last stroke
 * or all of them back, and done.
 */
export function ReviewDrawStrip({ tool, onTool, selected, onDelete, onClear, onDone, frame }: ReviewDrawStripProps) {
  const { left, top } = reviewDrawStripPlaceOf(frame);
  return (
    <Box {...stylex.props(styles.strip, styles.at(left, top))}>
      <IconButton name="Select" active={tool === 'select'} onClick={() => onTool('select')}><MousePointer2 size={14} /></IconButton>
      <IconButton name="Arrow" active={tool === 'arrow'} onClick={() => onTool('arrow')}><MoveUpRight size={14} /></IconButton>
      <IconButton name="Circle" active={tool === 'ellipse'} onClick={() => onTool('ellipse')}><Circle size={14} /></IconButton>
      <IconButton name="Pen" active={tool === 'path'} onClick={() => onTool('path')}><Pencil size={14} /></IconButton>
      <Box {...stylex.props(styles.rule)} />
      <IconButton name={selected ? 'Delete stroke' : 'Undo stroke'} hotkey="Delete stroke" onClick={onDelete} disabled={!onDelete}><Delete size={14} /></IconButton>
      <IconButton name="Clear strokes" onClick={onClear} disabled={!onClear}><Trash2 size={14} /></IconButton>
      <Box {...stylex.props(styles.rule)} />
      <IconButton name="Done drawing" hint="The strokes stay on the note you're writing, numbered as drawn, and go to the agent with it." onClick={onDone}><Check size={14} /></IconButton>
      <Text component="span" size="xs" {...stylex.props(styles.caption)}>{REVIEW_DRAW_CAPTIONS[tool]}</Text>
    </Box>
  );
}
