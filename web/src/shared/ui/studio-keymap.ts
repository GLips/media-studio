import type { HotkeyCallback, RegisterableHotkey, UseHotkeyDefinition, UseHotkeySequenceDefinition } from '@tanstack/react-hotkeys';
import { useLayoutEffect, useRef } from 'react';
import { registerStudioKey, type StudioKeyOptions, type StudioShortcut } from './studio-keymap-registry.ts';

/** Publish committed declarations only. Callback changes (including playhead ticks) never rebuild the registry. */
function useStudioDeclarations(definitions: StudioShortcut[], common?: StudioKeyOptions) {
  const rows = definitions.map(def => ({ ...def, options: { ...common, ...def.options } }));
  const committed = useRef<{ rows: StudioShortcut[]; signature: string; remove: (() => void)[] }>({ rows, signature: '', remove: [] });
  useLayoutEffect(() => {
    const state = committed.current;
    const signature = JSON.stringify(rows.map(row => {
      const { target, onRelease, ...policy } = row.options;
      return ['hotkey' in row ? row.hotkey : row.sequence, policy, !!target, !!onRelease];
    }));
    if (signature === state.signature) { state.rows = rows; return; }
    for (const remove of state.remove) remove();
    state.signature = signature;
    state.rows = rows;
    state.remove = rows.map((_, i) => registerStudioKey(() => state.rows[i]));
  });
  useLayoutEffect(() => {
    const state = committed.current;
    return () => {
      for (const remove of state.remove) remove();
      state.signature = '';
      state.remove = [];
    };
  }, []);
}

export function useStudioHotkeys(definitions: (Omit<UseHotkeyDefinition, 'options'> & { options?: StudioKeyOptions })[], common?: StudioKeyOptions) {
  useStudioDeclarations(definitions, common);
}

export function useStudioHotkey(hotkey: RegisterableHotkey, callback: HotkeyCallback, options?: StudioKeyOptions) {
  useStudioHotkeys([{ hotkey, callback, options }]);
}

export function useStudioHotkeySequences(definitions: UseHotkeySequenceDefinition[]) {
  useStudioDeclarations(definitions);
}
