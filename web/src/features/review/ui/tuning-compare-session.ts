import { tuningComparisonTakes } from '#lib/platform/tuning/models/tuning-comparison.ts';
import { useStudioHotkeys } from '#web/shared/ui/studio-keymap.ts';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { TuningChange, TuningKnob, TuningRoundView, TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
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
  const [alternatives, setAlternatives] = useState<TuningTake[]>([]);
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
  const compareControl = (knob: TuningKnob) => {
    const pair = tuningComparisonTakes(knob, current, new Set(takes.map(t => t.key)));
    setFailure(null);
    setAlternatives(pair);
    setSlots({ A: pair[0].key, B: pair[1].key });
    peek(undefined); hold(false); latch('A'); setMode('two-up'); setOpened(true);
  };
  takes.push(...alternatives);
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

  const leading = split ? presented.A : active;
  const trailing = split ? presented.B : undefined;
  const previousSlots = useRef('');
  const notifySlots = useEffectEvent((visibleTakes: readonly TuningTake[]) => onSlotsChange?.(visibleTakes));
  useEffect(() => {
    const visibleTakes = trailing ? [leading, trailing] : [leading];
    // The server may return a fresh object for an unchanged take when another reviewer keeps a snapshot.
    const digest = JSON.stringify(visibleTakes);
    if (previousSlots.current === digest) return;
    previousSlots.current = digest;
    notifySlots(visibleTakes);
  }, [leading, trailing]);

  function showMode(next: Mode) {
    setMode(opened && next === mode ? 'flip' : next); setOpened(true);
  }
  function toggle() {
    if (opened) {
      if (alternatives.length) {
        setAlternatives([]);
        setSlots({ A: view.original.key, B: currentKey });
      }
      setMode('flip'); latch('B'); hold(false);
    }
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
      if (opened && change.kind === 'pair' && alternatives.some(take => take.key === change.a.key || take.key === change.b.key)) toggle();
      return true;
    } catch (error) {
      setFailure({ change, reason: error instanceof Error ? error.message : 'Could not save take' }); return false;
    } finally { saving.current = false; setBusy(false); }
  }
  useStudioHotkeys(hotkeysEnabled ? [
    { hotkey: '\\', callback: () => hold(true), options: { requireReset: true, onRelease: () => hold(false), meta: { group: 'compare', name: 'Flip (hold)' } } },
    { hotkey: 'W', callback: () => showMode('wipe'), options: { requireReset: true, meta: { group: 'compare', name: 'Wipe' } } },
    { hotkey: 'Shift+W', callback: () => showMode('two-up'), options: { requireReset: true, meta: { group: 'compare', name: 'Side by side' } } },
  ] : []);
  return { opened, toggle, compareControl, side, latch, hold, wiping, twoUp, showMode, busy, save, motion,
    selected, presented, peek, preview, shown, split, compareWithCurrent, choose, takes, failure };
}
