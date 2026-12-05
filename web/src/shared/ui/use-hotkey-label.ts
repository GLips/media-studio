import { useSyncExternalStore } from 'react';
import { studioHotkeyBindings, subscribeToStudioKeys } from './studio-keymap-registry.ts';

export function useHotkeyRegistryString(read: () => string): string {
  return useSyncExternalStore(subscribeToStudioKeys, read, read);
}

/** The key bound to `name`, preferring a binding that's on now; '' when nothing registers that name. */
function hotkeyLabelOf(name: string): string {
  const named = studioHotkeyBindings().filter((b) => b.meta?.name === name);
  return (named.find((b) => b.enabled) ?? named[0])?.keys ?? '';
}

/**
 * The key bound to the action registered as `name`, formatted for this platform (⌘⇧C on a Mac), or null when nothing
 * registers that name now. Read from the live registry, so a tooltip can't drift from its binding.
 */
export function useHotkeyLabel(name: string): string | null {
  return useHotkeyRegistryString(() => hotkeyLabelOf(name)) || null;
}
