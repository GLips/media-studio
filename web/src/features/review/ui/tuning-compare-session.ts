import { useHotkeys } from '@tanstack/react-hotkeys';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { TuningChange, TuningRoundView, TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { TuningPane } from './tuning-compare-pane.tsx';

type Side = TuningPane['side'];
type Pair = Readonly<Record<Side, TuningTake>>;
type Mode = 'flip' | 'wipe' | 'two-up';
const other = (side: Side): Side => side === 'A' ? 'B' : 'A';
const currentKey = 'current';


/** A comparison holds two references. A question freezes both until the reviewer chooses a different pair. */
export function useTuningCompareSession({ view, current, write, onViewChange, onSlotsChange, hotkeysEnabled, reference, motionEnabled }: {
  view: TuningRoundView; current: TuningValues; write: (change: TuningChange) => Promise<void>;
  onViewChange?: (side: Side, take: TuningTake, editable: boolean) => void; hotkeysEnabled: boolean;
  onSlotsChange?: (takes: readonly TuningTake[]) => void; reference?: TuningTake; motionEnabled: boolean;
}) {
  const [opened, setOpened] = useState(false);
  const [mode, setMode] = useState<Mode>('flip');
  const [slots, setSlots] = useState({ A: view.original.key, B: currentKey });
  const [latched, latch] = useState<Side>('B');
  const [held, hold] = useState(false);
  const [peekKey, peek] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ change: TuningChange; reason: string } | null>(null);
  const saving = useRef(false);
  const currentTake = useMemo(() => ({ key: currentKey, label: 'Current', values: current }), [current]);
  const takes = [view.original, currentTake, ...view.takes];
  if (reference) takes.push(reference);
  const [previousReference, noteReference] = useState<TuningTake>();
  if (reference !== previousReference) {
    noteReference(reference);
    if (reference) {
      setSlots({ A: reference.key, B: currentKey });
      setOpened(true); setMode('two-up'); latch('B'); hold(false);
    }
  }
  const select = (key: string) => takes.find(take => take.key === key) ?? currentTake;
  const selected: Pair = { A: select(slots.A), B: opened || held ? select(slots.B) : currentTake };
  const restingSide = opened ? latched : 'B';
  const side = held ? other(restingSide) : restingSide;
  const preview = opened && !held && peekKey ? select(peekKey) : undefined;
  const presented = preview ? { ...selected, [side]: preview } : selected;
  const active = presented[side];
  const twoUp = opened && mode === 'two-up' && !held && !preview;
  const wiping = opened && mode === 'wipe' && !held && !preview;
  const split = twoUp || wiping;
  const shown = opened || held;
  const movie = view.current.round.subject.kind === 'video' || view.current.round.subject.kind === 'blockout';
  const hasCheckedEvidence = reference && (active.key === reference.key || (split && presented[other(side)].key === reference.key));
  const motion = motionEnabled && movie && !hasCheckedEvidence;
  const editable = !shown && active.key === currentKey;
  const notify = useEffectEvent((s: Side, take: TuningTake, canEdit: boolean) => onViewChange?.(s, take, canEdit));
  useEffect(() => { notify(side, active, editable); }, [side, active, editable]);

  const first = shown ? presented.A : null;
  const second = presented.B;
  const previousSlots = useRef('');
  const notifySlots = useEffectEvent((visibleTakes: readonly TuningTake[]) => onSlotsChange?.(visibleTakes));
  useEffect(() => {
    const visibleTakes = first ? [first, second] : [second];
    // The server may return a fresh object for an unchanged take when another reviewer keeps a snapshot.
    const digest = JSON.stringify(visibleTakes);
    if (previousSlots.current === digest) return;
    previousSlots.current = digest;
    notifySlots(visibleTakes);
  }, [first, second]);

  function showMode(next: Mode) {
    setMode(opened && next === mode ? 'flip' : next); setOpened(true);
  }
  function toggle() {
    if (opened) { setMode('flip'); latch('B'); hold(false); }
    peek(undefined);
    setOpened(!opened);
  }
  function choose(slot: Side, take: TuningTake) {
    peek(undefined);
    setSlots(previous => ({ ...previous, [slot]: take.key })); latch(slot);
  }
  function compareWithCurrent(take: TuningTake) {
    setSlots({ A: take.key, B: currentKey }); setMode('two-up'); setOpened(true); latch('B');
  }
  async function save(change: TuningChange) {
    if (saving.current) return false;
    saving.current = true; setBusy(true); setFailure(null);
    try {
      await write(change);
      return true;
    } catch (error) {
      setFailure({ change, reason: error instanceof Error ? error.message : 'Could not save take' }); return false;
    } finally { saving.current = false; setBusy(false); }
  }
  useHotkeys(hotkeysEnabled ? [
    { hotkey: '\\', callback: () => hold(true), options: { meta: { group: 'compare', name: 'Flip (hold)' } } },
    { hotkey: 'W', callback: () => showMode('wipe'), options: { requireReset: true, meta: { group: 'compare', name: 'Wipe' } } },
    { hotkey: 'Shift+W', callback: () => showMode('two-up'), options: { requireReset: true, meta: { group: 'compare', name: 'Side by side' } } },
  ] : []);
  useEffect(() => {
    function keyUp(event: KeyboardEvent) { if (event.code === 'Backslash' || event.key === '\\') hold(false); }
    const reset = () => hold(false);
    window.addEventListener('keyup', keyUp); window.addEventListener('blur', reset);
    return () => { window.removeEventListener('keyup', keyUp); window.removeEventListener('blur', reset); };
  }, []);
  return { opened, toggle, side, latch, hold, wiping, twoUp, showMode, busy, save, motion,
    selected, presented, peek, preview, shown, split, compareWithCurrent, choose, takes, failure };
}
