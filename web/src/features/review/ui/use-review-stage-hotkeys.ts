import { useState } from 'react';
import type { UseHotkeyDefinition } from '@tanstack/react-hotkeys';
import { useStudioHotkeys } from '#web/shared/ui/studio-keymap.ts';
import type { ReviewMark } from '#lib/output/review/models/review-threads.ts';

/** What a drag does in draw mode: draws a stroke of that kind, or with `select`, picks a stroke up and moves it. */
export type ReviewDrawTool = ReviewMark['kind'] | 'select';

type ReviewStageHotkeyActions = {
  /** Where the cheatsheet lists `Z`, `H` and `D`: beside a video's playback keys, or a still's own. */
  readonly group: 'playback' | 'still';
  readonly toggleActualSize: () => void;
  readonly cycleGuides: () => void;
  readonly toggleDraw: () => void;
  /** Null when there's no other version to compare with: the compare keys are left out. */
  readonly compare: { readonly flip: () => void; readonly wipe: () => void; readonly side: () => void } | null;
  /** Set only in draw mode, when the tool keys and Backspace belong to the strokes. */
  readonly draw: {
    readonly setTool: (tool: ReviewDrawTool) => void;
    /** The selected stroke, else the last drawn. */
    readonly deleteStroke: () => void;
    readonly clearMarks: () => void;
    /** Lets go of the selected stroke, else leaves draw mode. */
    readonly back: () => void;
  } | null;
};

const stageKey = (hotkey: UseHotkeyDefinition['hotkey'], group: 'playback' | 'still' | 'compare' | 'draw', name: string, callback: () => void): UseHotkeyDefinition =>
  ({ hotkey, callback, options: { meta: { group, name } } });

/**
 * The stage's keys: `Z` 1:1, `H` guides, `D` draw; compare's `\` (held), `W` and `Shift+W`; and, while drawing, the
 * tools, `S` to select, `Backspace` and `Escape`. Keys that don't apply are left out, not disabled, since a disabled key still holds
 * its binding. Answers whether `\` is held, which flips to the other version.
 */
export function useReviewStageHotkeys({ group, toggleActualSize, cycleGuides, toggleDraw, compare, draw }: ReviewStageHotkeyActions): { flipped: boolean } {
  const [held, hold] = useState(false);
  useStudioHotkeys([
    stageKey('Z', group, 'Fit / 1:1', toggleActualSize),
    stageKey('H', group, 'Guides', cycleGuides),
    stageKey('D', group, 'Draw', toggleDraw),
    ...(compare ? [
      { hotkey: '\\' as const, callback: () => { compare.flip(); hold(true); },
        options: { onRelease: () => hold(false), requireReset: true, meta: { group: 'compare' as const, name: 'Flip (hold)' } } },
      stageKey('W', 'compare', 'Wipe', compare.wipe),
      stageKey('Shift+W', 'compare', 'Side by side', compare.side),
    ] : []),
    ...(draw ? [
      stageKey('S', 'draw', 'Select', () => draw.setTool('select')),
      stageKey('A', 'draw', 'Arrow', () => draw.setTool('arrow')),
      stageKey('C', 'draw', 'Circle', () => draw.setTool('ellipse')),
      stageKey('P', 'draw', 'Pen', () => draw.setTool('path')),
      stageKey('Backspace', 'draw', 'Delete stroke', draw.deleteStroke),
      stageKey('Shift+Backspace', 'draw', 'Clear strokes', draw.clearMarks),
      stageKey('Escape', 'draw', 'Done drawing', draw.back),
    ] : []),
  ]);
  return { flipped: compare !== null && held };
}
