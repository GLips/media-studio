import { getKeyStateTracker, type UseHotkeyDefinition } from '@tanstack/react-hotkeys';
import { useStudioHotkeys } from '#web/shared/ui/studio-keymap.ts';
import { adjacentTuningEdit } from './tuning-lane-clock.ts';
import { markedLoop } from './tuning-loop.ts';
import type { useTuningTransport } from './use-tuning-transport.ts';

type Actions = {
  transport: ReturnType<typeof useTuningTransport>; frames: number; edits: readonly number[];
  playable: boolean; editing: boolean; togglePlay: () => void;
  note: () => void; escape?: { name: string; run: () => void };
};

const key = (hotkey: UseHotkeyDefinition['hotkey'], name: string, callback: () => void, requireReset = false): UseHotkeyDefinition =>
  ({ hotkey, callback, options: { requireReset, meta: { group: 'playback', name } } });

/** Buttons, the playhead and the keyboard drive the same clock. K held with J/L steps once. */
export function useTuningPlaybackHotkeys({ transport, frames, edits, playable, editing, togglePlay, note, escape }: Actions) {
  const { frame, region, stepBy, seek, setRegion } = transport;
  const shuttle = (direction: -1 | 1) => () => getKeyStateTracker().isKeyHeld('K') ? stepBy(direction) : transport.shuttle(direction);
  const edit = (direction: -1 | 1) => () => {
    const next = adjacentTuningEdit(edits, frame, direction);
    if (next !== undefined) seek(next);
  };
  useStudioHotkeys([
    ...(playable ? [key('Space', 'Play', togglePlay, true)] : []),
    ...(playable && !editing ? [
      key('J', 'Reverse', shuttle(-1), true),
      key('K', 'Stop', transport.pause),
      key('L', 'Forward', shuttle(1), true),
      key('ArrowLeft', 'Frame back', () => stepBy(-1)),
      key('ArrowRight', 'Frame forward', () => stepBy(1)),
      key('Shift+ArrowLeft', 'Ten frames back', () => stepBy(-10)),
      key('Shift+ArrowRight', 'Ten frames forward', () => stepBy(10)),
      key('Home', 'Start', () => seek(0)),
      key('End', 'End', () => seek(frames - 1)),
      key('ArrowUp', 'Previous edit or cue', edit(-1)),
      key('ArrowDown', 'Next edit or cue', edit(1)),
      key('I', 'Mark in', () => setRegion(markedLoop(region, 'from', frame))),
      key('O', 'Mark out', () => setRegion(markedLoop(region, 'end', frame))),
      key('Alt+I', 'Clear in', () => setRegion({ ...region, from: 0 })),
      key('Alt+O', 'Clear out', () => setRegion({ ...region, end: frames - 1 })),
      key('Alt+X', 'Clear marks', () => setRegion({ from: 0, end: frames - 1 })),
      key('Shift+I', 'Go to in', () => seek(region.from)),
      key('Shift+O', 'Go to out', () => seek(region.end)),
      key('/', 'Loop', transport.toggleLoop, true),
    ] : []),
    ...(!editing ? [{ hotkey: 'N' as const, callback: note, options: { meta: { name: 'Note here', group: 'notes' as const } } }] : []),
    ...(escape ? [{ hotkey: 'Escape' as const, callback: escape.run, options: { escapeLayer: 'mode' as const, meta: { name: escape.name, group: 'playback' as const } } }] : []),
  ]);
}
