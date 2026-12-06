import {
  DEFAULT_SEQUENCE_TIMEOUT, formatForDisplay, formatHotkeySequence, getHotkeyManager, getKeyStateTracker, getSequenceManager,
  matchesKeyboardEvent, normalizeRegisterableHotkey, type HotkeyCallback, type HotkeyCallbackContext, type HotkeyMeta,
  type HotkeySequence, type UseHotkeyDefinition, type UseHotkeyOptions, type UseHotkeySequenceDefinition,
} from '@tanstack/react-hotkeys';

type NativePolicy = Pick<UseHotkeyOptions, 'target' | 'enabled' | 'meta' | 'ignoreInputs' | 'requireReset' | 'preventDefault' | 'stopPropagation'>;
export type StudioKeyOptions = NativePolicy & {
  /** The active drag wins Escape even when focus is in a panel. Scoped actions otherwise win from the inside out. */
  escapeLayer?: 'gesture' | 'mode' | 'page';
  /** Called on release, window blur, or removal of the binding while held. */
  onRelease?: () => void;
};
export type StudioShortcut = (Omit<UseHotkeyDefinition, 'options'> | Omit<UseHotkeySequenceDefinition, 'options'>) & { options?: StudioKeyOptions };
export type StudioHotkeyBinding = { meta: HotkeyMeta | undefined; keys: string; enabled: boolean };

const listeners = new Set<() => void>();
type Binding = { read: () => StudioShortcut; release?: () => void };
type Chord = { bindings: Set<Binding>; unregister: () => void };
const chords = new Map<string, Chord>();

export function subscribeToStudioKeys(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function studioHotkeyBindings(): StudioHotkeyBinding[] {
  return [...chords.values()].flatMap(({ bindings }) => [...bindings].map(({ read }) => {
    const key = read();
    const keys = 'hotkey' in key ? formatForDisplay(key.hotkey) : formatHotkeySequence(key.sequence);
    return { meta: key.options?.meta, keys, enabled: key.options?.enabled !== false };
  }));
}

function textField(node: Element) {
  if (node instanceof HTMLInputElement) return !node.readOnly && !['checkbox', 'radio', 'button', 'reset', 'submit', 'range', 'color', 'file', 'image'].includes(node.type);
  return (node instanceof HTMLTextAreaElement && !node.readOnly) || (node instanceof HTMLElement && node.isContentEditable);
}

/** A widget that already handled the key gets first say. Then the active drag, the innermost scoped owner, the current mode, and the page. */
function priority(options: StudioKeyOptions, event: KeyboardEvent, context: HotkeyCallbackContext): number {
  const node = event.target instanceof Element ? event.target : document.activeElement;
  const scoped = options.target;
  const owner = scoped && 'current' in scoped ? scoped.current : scoped;
  if (options.enabled === false || (scoped && (!owner || (owner instanceof Element && !owner.contains(node))))) return -1;
  const { key, ctrl, meta } = context.parsedHotkey;
  if (node) {
    const dialogs = 'dialog[open], [role="dialog"], [role="alertdialog"]';
    const dialog = node.closest(dialogs) ?? document.querySelector(dialogs);
    if (dialog && (key === 'Escape' || !dialog.closest('[data-studio-keys-open="false"]')) && !(owner instanceof Element && dialog.contains(owner))) {
      const helpToggle = dialog.closest('[data-studio-keys-open="true"]') && key === '/' && event.shiftKey;
      if (!helpToggle) return -1;
    }
    if (node.closest('select') && (key === 'Escape' || key === 'Space' || key === 'Enter')) return -1;
    if (textField(node) && (options.ignoreInputs ?? (!ctrl && !meta))) return -1;
    if (!node.closest('[data-studio-playhead]') && node.closest('select,input[type="range"],[role="slider"]') && /^(Arrow|Home$|End$|Page)/.test(key)) return -1;
  }
  if (key === 'Escape' && options.escapeLayer === 'gesture') return 10000;
  if (owner instanceof Element && node) {
    // The note editor can sit inside the thread. Its Escape closes the editor before Escape can leave the thread.
    let depth = 0;
    for (let p: Element | null = owner; p; p = p.parentElement) depth++;
    return 100 + depth;
  }
  return key === 'Escape' && options.escapeLayer === 'mode' ? 2 : 1;
}

function completesSequence(event: KeyboardEvent) {
  const now = Date.now();
  return [...getSequenceManager().registrations.state.values()].some(s => {
    const next = s.sequence[s.matchedStepCount];
    return next && s.matchedStepCount > 0 && now - s.partialMatchLastKeyTime <= (s.options.timeout ?? DEFAULT_SEQUENCE_TIMEOUT) && matchesKeyboardEvent(event, next);
  });
}

function trackRelease(binding: Binding, key: string) {
  if (binding.release) return;
  const tracker = getKeyStateTracker();
  const release = () => {
    sub.unsubscribe();
    binding.release = undefined;
    binding.read().options?.onRelease?.();
  };
  const sub = tracker.store.subscribe(() => { if (!tracker.isKeyHeld(key)) release(); });
  binding.release = release;
}

function dispatch(bindings: Set<Binding>, event: KeyboardEvent, context: HotkeyCallbackContext) {
  if (event.defaultPrevented || event.isComposing) return;
  let winner: Binding | undefined, best = -1;
  for (const binding of bindings) {
    const score = priority(binding.read().options ?? {}, event, context);
    if (score > best) { winner = binding; best = score; }
  }
  if (!winner) return;
  const def = winner.read(), options = def.options ?? {};
  if ('hotkey' in def && completesSequence(event)) return;
  if (options.preventDefault !== false) event.preventDefault();
  if (options.stopPropagation !== false) event.stopPropagation();
  if (event.repeat && (options.requireReset || context.parsedHotkey.key === 'Space' || context.parsedHotkey.key === 'Escape')) return;
  if (options.onRelease) trackRelease(winner, event.key);
  def.callback(event, context);
}

const deferToStudioPolicy = { ignoreInputs: false, preventDefault: false, stopPropagation: false };

/** G typed in a note belongs to that field. Changing focus starts a new sequence, including while the field unmounts. */
function bindSequence(keys: HotkeySequence, run: HotkeyCallback) {
  const manager = getSequenceManager();
  let handle = manager.register(keys, run, deferToStudioPolicy);
  const reset = () => {
    if (!manager.registrations.state.get(handle.id)?.matchedStepCount) return;
    handle.unregister();
    handle = manager.register(keys, run, deferToStudioPolicy);
  };
  document.addEventListener('focusout', reset);
  return { unregister: () => { document.removeEventListener('focusout', reset); handle.unregister(); } };
}

export function registerStudioKey(read: () => StudioShortcut) {
  const def = read();
  // Start tracking modifiers and held keys before the first press, including K held with J/L.
  if (!chords.size) getKeyStateTracker();
  const id = 'hotkey' in def ? normalizeRegisterableHotkey(def.hotkey) : def.sequence.join(' ');
  let chord = chords.get(id);
  if (!chord) {
    const bindings = new Set<Binding>();
    const run: HotkeyCallback = (event, context) => dispatch(bindings, event, context);
    // TanStack matches physical event.code for macOS Option dead keys and composed characters. Its native input
    // filter includes checkboxes, so let the studio's focus policy decide whether to consume a matched event.
    const handle = 'hotkey' in def ? getHotkeyManager().register(def.hotkey, run, deferToStudioPolicy) : bindSequence(def.sequence, run);
    chord = { bindings, unregister: () => handle.unregister() };
    chords.set(id, chord);
  }
  const binding: Binding = { read };
  chord.bindings.add(binding);
  for (const listener of listeners) listener();
  return () => {
    binding.release?.();
    chord.bindings.delete(binding);
    if (!chord.bindings.size) { chord.unregister(); chords.delete(id); }
    for (const listener of listeners) listener();
  };
}
