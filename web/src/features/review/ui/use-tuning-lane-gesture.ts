import { flushSync } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import type { TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { TuningLanesProps } from './tuning-lane-clock.ts';
import { tuningJoin } from './tuning-lane-clock.ts';

export type LaneSample = { values: TuningValues; frame: number; label?: string };
type LaneEdit = { id: string; owner: Element; start: TuningValues; sample?: LaneSample; pending?: () => LaneSample; raf?: number };

/** One captured gesture and at most one pending inverse/seek, shared by the curve and the time edge. */
export function useTuningLaneGesture(props: TuningLanesProps, replay: boolean, loop: boolean) {
  const active = useRef<LaneEdit | null>(null);
  const [readout, setReadout] = useState<string>();
  const [activeId, setActiveId] = useState<string>();
  const [frozenFrames, setFrozenFrames] = useState<number>();
  const release = () => {
    const edit = active.current;
    if (edit?.raf !== undefined) cancelAnimationFrame(edit.raf);
    active.current = null;
    setActiveId(undefined);
    setFrozenFrames(undefined);
    setReadout(undefined);
    return edit;
  };
  const cancel = () => { if (release()) props.onCancel(); };
  const cancelRef = useRef(cancel);
  useEffect(() => { cancelRef.current = cancel; });
  useEffect(() => {
    let cancelled = false;
    const key = (e: KeyboardEvent) => {
      if (active.current && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cancelled = true; cancelRef.current(); }
    };
    const keyUp = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && cancelled) { e.stopImmediatePropagation(); cancelled = false; }
    };
    const blur = () => cancelRef.current();
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', keyUp, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', keyUp, true);
      window.removeEventListener('blur', blur);
      blur();
    };
  }, []);
  const begin = (id: string, owner: Element) => {
    if (active.current) return;
    active.current = { id, owner, start: props.values };
    setActiveId(id);
    props.onBegin(id);
    props.onSelect(id);
    setFrozenFrames(props.resolved.frames);
  };
  const preview = (compute: () => LaneSample) => {
    const edit = active.current;
    if (!edit) return;
    const present = (sample: LaneSample) => {
      edit.sample = sample;
      flushSync(() => {
        props.onPreview(sample.values, sample.frame);
        setReadout(sample.label);
      });
    };
    if (edit.raf !== undefined) {
      edit.pending = compute;
      return;
    }
    // Most pointer moves already arrive once per paint. Present the first immediately,
    // and coalesce only the additional events inside the same display interval.
    present(compute());
    edit.raf = requestAnimationFrame(() => {
      edit.raf = undefined;
      const pending = edit.pending;
      edit.pending = undefined;
      if (pending) present(pending());
    });
  };
  const finish = () => {
    const edit = release();
    if (!edit) return;
    const sample = edit.pending?.() ?? edit.sample;
    if (!sample || JSON.stringify(sample.values[edit.id]) === JSON.stringify(edit.start[edit.id])) { props.onCancel(); return; }
    const clock = props.resolve(sample.values);
    const lane = clock.lanes.find(l => l.id === edit.id);
    props.onPreview(sample.values, sample.frame);
    props.onLand(sample.values, edit.id, lane && replay ? tuningJoin(clock, lane, sample.frame, loop) : undefined);
    if (edit.owner instanceof HTMLElement || edit.owner instanceof SVGElement) edit.owner.focus({ preventScroll: true });
  };
  return { active, activeId, readout, frozenFrames, begin, preview, finish, cancel };
}

export type TuningLaneGesture = ReturnType<typeof useTuningLaneGesture>;
