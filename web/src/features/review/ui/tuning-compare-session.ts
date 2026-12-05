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
  const [pair, setPair] = useState<Pair | null>(null);
  const [recorded, judge] = useState<{ a: TuningTake; b: TuningTake; text: string; winner?: Side } | null>(null);
  const judgment = pair && recorded?.a === pair.A && recorded.b === pair.B ? recorded.text : null;
  const winner = judgment ? recorded?.winner : undefined;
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
      setSlots({ A: reference.key, B: currentKey }); setPair(null); judge(null);
      setOpened(true); setMode('two-up'); latch('B'); hold(false);
    }
  }
  const select = (key: string) => takes.find(take => take.key === key) ?? currentTake;
  const selected: Pair = pair ?? { A: select(slots.A), B: opened || held ? select(slots.B) : currentTake };
  const restingSide = opened ? latched : 'B';
  const side = held ? other(restingSide) : restingSide;
  const active = selected[side];
  const twoUp = opened && mode === 'two-up' && !held;
  const wiping = opened && mode === 'wipe' && !held;
  const split = twoUp || wiping;
  const shown = opened || held;
  const movie = view.current.round.subject.kind === 'video' || view.current.round.subject.kind === 'blockout';
  const hasCheckedEvidence = reference && (selected[side].key === reference.key || (split && selected[other(side)].key === reference.key));
  const motion = motionEnabled && movie && !hasCheckedEvidence;
  const editable = pair === null && active.key === currentKey;
  const notify = useEffectEvent((s: Side, take: TuningTake, canEdit: boolean) => onViewChange?.(s, take, canEdit));
  useEffect(() => { notify(side, active, editable); }, [side, active, editable]);

  const first = shown ? selected.A : null;
  const second = selected.B;
  const previousSlots = useRef('');
  const notifySlots = useEffectEvent((presented: readonly TuningTake[]) => onSlotsChange?.(presented));
  useEffect(() => {
    const presented = first ? [first, second] : [second];
    // The server may return a fresh object for an unchanged take when another reviewer keeps a snapshot.
    const digest = JSON.stringify(presented);
    if (previousSlots.current === digest) return;
    previousSlots.current = digest;
    notifySlots(presented);
  }, [first, second]);

  function leavePair() { setPair(null); judge(null); }
  function showMode(next: Mode) {
    leavePair(); setMode(opened && next === mode ? 'flip' : next); setOpened(true);
  }
  function toggle() {
    if (opened) { leavePair(); setMode('flip'); latch('B'); hold(false); }
    setOpened(!opened);
  }
  function beginPair() {
    if (pair) { leavePair(); return; }
    setPair(selected); setOpened(true); setMode('flip'); latch('A'); judge(null);
  }
  function choose(slot: Side, take: TuningTake) {
    leavePair(); setSlots(previous => ({ ...previous, [slot]: take.key })); latch(slot);
  }
  function compareWithCurrent(take: TuningTake) {
    leavePair(); setSlots({ A: take.key, B: currentKey }); setMode('two-up'); setOpened(true); latch('B');
  }
  async function save(change: TuningChange) {
    if (saving.current) return false;
    saving.current = true; setBusy(true); setFailure(null);
    try {
      await write(change);
      if (change.kind === 'pair') {
        const text = change.answer === 'indistinguishable' ? 'Can’t tell recorded' : `${change.answer === 'a' ? '1' : '2'} picked`;
        const winnerSide = change.answer === 'a' ? 'A' : 'B';
        judge({ a: change.a, b: change.b, text, winner: change.answer === 'indistinguishable' ? undefined : winnerSide });
      }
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
  return { opened, toggle, side, latch, pair, beginPair, hold, wiping, twoUp, showMode, busy, save, motion,
    selected, shown, split, compareWithCurrent, choose, takes, judgment, winner, failure };
}
