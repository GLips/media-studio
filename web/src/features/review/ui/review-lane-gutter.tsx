import { UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { AudioWaveform, Quote } from 'lucide-react';
import type { ReactNode } from 'react';
import { HotkeyTooltip } from '#web/shared/ui/hotkey-tooltip.tsx';
import { colors, fonts, typography } from '#web/shared/ui/theme.stylex.ts';
import type { ReviewLaneId } from './review-dock.tsx';

/**
 * Each lane's glyph and name; the ruler has none, as it never hides. Voice and sound are drawn as icons: `”` and `∿`
 * are slivers in any font at the gutter's size.
 */
const REVIEW_LANE_GLYPHS: Readonly<Record<Exclude<ReviewLaneId, 'ruler'>, { glyph: ReactNode; name: string; hint: string }>> = {
  scenes: { glyph: '▤', name: 'Scenes', hint: 'The storyboard\'s scenes. Shift+[ and Shift+] jump between them.' },
  marks: { glyph: '▽', name: 'Cues', hint: 'The storyboard\'s cues, the moments its scenes are timed on. ; and \' jump between them; a click seeks.' },
  notes: { glyph: '●', name: 'Notes', hint: 'Notes on this render. Drag here to set a range for a new note, which the loop then plays.' },
  voice: { glyph: <Quote size={11} />, name: 'Voice', hint: 'The voiced lines, word by word.' },
  sound: { glyph: <AudioWaveform size={12} />, name: 'Sound', hint: 'The mix\'s waveform.' },
};

const styles = stylex.create({
  glyph: {
    width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
    fontFamily: fonts.mono, lineHeight: typography.lineHeight,
    color: { default: colors.dim, ':hover': colors.cream }, backgroundColor: { default: 'transparent', ':hover': colors.raised },
    outlineColor: colors.cream, outlineWidth: { default: 0, ':focus-visible': '1px' }, outlineStyle: 'solid', outlineOffset: '-1px',
  },
  // Folded, the glyph stays plain to see: it's the only way back to the lane.
  hidden: { color: colors.dim, backgroundColor: colors.laneA },
});

type ReviewLaneGutterProps = { readonly lane: Exclude<ReviewLaneId, 'ruler'>; readonly hidden: boolean; readonly onToggle: () => void };

/** A lane's glyph in the dock's left column: named on hover, and a click folds the lane to a sliver or opens it again. */
export function ReviewLaneGutter({ lane, hidden, onToggle }: ReviewLaneGutterProps) {
  const { glyph, name, hint } = REVIEW_LANE_GLYPHS[lane];
  return (
    <HotkeyTooltip name={hidden ? `Show ${name.toLowerCase()}` : `Hide ${name.toLowerCase()}`} hint={hint}>
      <UnstyledButton aria-label={name} aria-pressed={!hidden} onClick={onToggle} fz="sm" {...stylex.props(styles.glyph, hidden && styles.hidden)}>
        {glyph}
      </UnstyledButton>
    </HotkeyTooltip>
  );
}
