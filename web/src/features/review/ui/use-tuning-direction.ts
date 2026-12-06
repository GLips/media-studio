import { useRef, useState } from 'react';
import type { ResolvedTuning, TuningBeat, TuningKnob, TuningPoint } from '#lib/platform/tuning/models/tuning.ts';
import { tuningTargetEdges } from './tuning-lane-clock.ts';

function belongs(beat: TuningBeat, id?: string) {
  return !!id && (beat.controls.includes(id) || beat.details?.includes(id));
}

/** Inspector, curve and picture handles share a selection. Scrubbing leaves an explicitly picked beat open. */
export function useTuningDirection(knobs: readonly TuningKnob[], resolved: ResolvedTuning<unknown>, still: boolean,
  evidenceFrame: number, locatedAt: number, openBeat: (frame: number) => void) {
  const [selection, select] = useState<string | undefined>(() =>
    resolved.lanes.find(l => l.intervals.some(span => span.from <= evidenceFrame && evidenceFrame < span.end))?.id);
  const [pickedTarget, setTarget] = useState<string | null>();
  const point = useRef<{ at: TuningPoint; frame: number } | undefined>(undefined);
  const available = still ? knobs.filter(k => {
    if (k.editor.view === 'timing') return false;
    if (resolved.grips(evidenceFrame).some(g => g.knob === k.id)) return true;
    if (k.placements.length && !k.placements.some(p => !p.target || resolved.region(p.target, evidenceFrame))) return false;
    const intervals = resolved.lanes.find(l => l.id === k.id)?.intervals;
    return !intervals?.length || intervals.some(i => i.from <= evidenceFrame && evidenceFrame < i.end);
  }) : knobs;
  const beats = still ? undefined : resolved.beats;
  const [beatId, setBeatId] = useState<string>();
  const beat = beats?.find(b => b.id === beatId) ?? beats?.find(b => b.from <= locatedAt && locatedAt < b.end) ?? beats?.[0];
  const activeId = beat && !belongs(beat, selection) ? beat.controls[0] : selection;
  const knob = available.find(k => k.id === activeId) ?? available[0];
  function chooseBeat(next: TuningBeat) {
    setBeatId(next.id);
    setTarget(null);
    select(next.controls[0]);
    openBeat(next.from);
  }
  function focusControl(id: string | undefined) {
    if (id && beat && !belongs(beat, id)) {
      const nearby = beats?.filter(b => belongs(b, id));
      const next = nearby?.find(b => b.from <= evidenceFrame && evidenceFrame < b.end) ?? nearby?.[0];
      if (next) setBeatId(next.id);
    } else if (beat) setBeatId(beat.id);
    select(id);
  }
  const selected = knob?.id ?? null;
  const beatKnobs = beat ? available.filter(k => beat.controls.includes(k.id) || k.id === beat.curve || k.id === selected) : available;
  const placements = knob?.placements.flatMap(p => p.target ? [p.target] : []) ?? [];
  const projected = pickedTarget && placements.includes(pickedTarget) && resolved.region(pickedTarget, evidenceFrame)
    ? pickedTarget : placements.find(id => resolved.region(id, evidenceFrame)) ?? placements[0] ?? null;
  const target = pickedTarget === null ? null : projected;
  function selectTarget(id: string | null, at?: TuningPoint) {
    setTarget(id);
    if (!id) { point.current = undefined; return; }
    point.current = at && { at, frame: evidenceFrame };
    const atBeat = beatKnobs.filter(k => k.placements.some(p => p.target === id));
    const located = atBeat.length ? atBeat : available.filter(k => k.placements.some(p => p.target === id));
    const timing = !still && id ? tuningTargetEdges(resolved, located)[0] : undefined;
    const spatial = still ? resolved.grips(evidenceFrame).find((g) => g.target === id)?.knob : undefined;
    const currentControl = beat && located.find(k => k.id === selected);
    focusControl(spatial ?? currentControl?.id ?? (timing?.id ?? located[0]?.id) ?? available[0]?.id);
  }
  function selectKnob(id: string) {
    const picked = knobs.find((k) => k.id === id);
    const targets = picked?.placements.flatMap((p) => (p.target ? [p.target] : [])) ?? [];
    if (!target || !targets.includes(target)) {
      const next = targets[0] ?? null;
      if (next !== target) {
        setTarget(next);
        point.current = undefined;
      }
    }
    focusControl(id);
  }
  return {available, beat, chooseBeat, focusControl, setTarget, point, knob, selected, beatKnobs, target, selectTarget, selectKnob};
}
