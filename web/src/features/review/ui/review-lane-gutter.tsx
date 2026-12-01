import { Box } from '@mantine/core';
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
    width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'help',
    fontFamily: fonts.mono, lineHeight: typography.lineHeight, color: { default: colors.dim, ':hover': colors.cream },
  },
});

/**
 * A lane's glyph in the dock's left column, a label only: hover names the lane and says what it shows. Lanes don't
 * hide; one with nothing to show isn't drawn at all.
 */
export function ReviewLaneGutter({ lane }: { readonly lane: Exclude<ReviewLaneId, 'ruler'> }) {
  const { glyph, name, hint } = REVIEW_LANE_GLYPHS[lane];
  return (
    <HotkeyTooltip name={name} hint={hint}>
      <Box role="img" aria-label={name} fz="sm" {...stylex.props(styles.glyph)}>{glyph}</Box>
    </HotkeyTooltip>
  );
}
