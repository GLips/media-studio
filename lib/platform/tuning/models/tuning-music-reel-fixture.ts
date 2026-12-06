// A plain-data stand-in for the music reel's turn: two boxes exchange places over eight frames on a 120 BPM grid.
import { defineTuningGizmo } from './tuning-gizmo.ts';
import { numberKnob } from './tuning-knobs.ts';
import { directablePart } from './tuning-object.ts';
import { tuningGroups } from './tuning-groups.ts';
import { responseCurveAt, responseCurveKnob } from './response-curve.ts';
import { canonicalTuningValues, initialTuningValues } from './tuning-values.ts';
import type { Tuning, TuningJson, TuningKnob, TuningRect, TuningRoundView, TuningSpan, TuningTimingKnob, TuningValues } from './tuning.ts';

const beforeReveal: TuningSpan = { from: { scene: 'turn', edge: 'start' }, to: { scene: 'turn', cue: 'reveal' } };
const exchange: TuningSpan = { from: beforeReveal.to, to: { ...beforeReveal.to, offsetFrames: 8 } };
const targets = ['before', 'after'].map(target => ({ target, spans: [exchange] }));
const numericReveal = numberKnob('turn.reveal', { label: 'When it enters', unit: 'beats', initial: 2, min: 0, max: 3, placements: [{ spans: [beforeReveal] }] });
const reveal: TuningTimingKnob = { ...numericReveal, editor: { ...numericReveal.editor, view: 'timing' }, edge: { span: beforeReveal, grip: 'to', changesSceneEnd: false } };
const ease = responseCurveKnob('turn.ease', { label: 'How it arrives', placements: targets,
  initial: { points: [{ x: 0, y: 0, slope: 0 }, { x: 1, y: 1, slope: 0 }] } });
const size = numberKnob('turn.panelSize', { label: 'Incoming panel size', unit: '×', initial: 1, min: 0.5, max: 1.5, step: 0.05, placements: [{ target: 'after' }] });
const snap = numberKnob('turn.arrivalSnap', { label: 'Arrival snap', initial: 0, min: 0, max: 1, step: 0.1, placements: targets });
const { objects, groups, knobs } = tuningGroups([directablePart({ id: 'arrival', label: 'Panel arrival', properties: [reveal, ease, size, snap] })]);
const initial = initialTuningValues(knobs);

function read<T extends TuningJson>(control: TuningKnob<T>, values: TuningValues): T {
  const value = values[control.id];
  if (!control.editor.validate(value)) throw new Error(`Invalid fixture value for ${control.id}`);
  return value;
}

/** A resolver the viewer can use without React, a fitted track or a render checkout. Frame coordinates are reel-wide. */
export const musicReelTuning: Tuning<{ progress(frame: number): number }> = {
  objects, groups, knobs,
  presets: [{ key: 'snap', label: 'Snap', values: { ...initial, [snap.id]: 0.7 } }],
  resolve(subject, input) {
    if ((subject.kind !== 'video' && subject.kind !== 'frame') || subject.composition !== 'music-reel') throw new Error('Expected the fixture music reel');
    const values = canonicalTuningValues(knobs, input);
    const start = 60, end = 120, beatFrames = 15;
    const edge = start + Math.round(read(reveal, values) * beatFrames);
    const scale = read(size, values), strength = read(snap, values), shape = read(ease, values);
    const progress = (frame: number) => {
      const t = Math.max(0, Math.min(1, (frame - edge) / 8));
      return responseCurveAt(shape, 1 - (1 - t) ** (1 + strength * 3));
    };
    const region = (target: string, frame: number): TuningRect | null => {
      if (frame < start || frame >= end || (target !== 'before' && target !== 'after')) return null;
      const p = progress(frame);
      const x = target === 'after' ? 1960 - 1600 * p : 360 - 1660 * p;
      const zoom = target === 'after' ? scale : 1;
      const rect = { x: (x + 600 * (1 - zoom)) / 1920, y: (240 + 300 * (1 - zoom)) / 1080, width: 1200 * zoom / 1920, height: 600 * zoom / 1080 };
      return rect.x < 1 && rect.x + rect.width > 0 ? rect : null;
    };
    const panel = defineTuningGizmo(size, values, {
      target: 'after', axis: 'x', label: 'Drag to resize',
      project(frame) {
        const box = region('after', frame);
        return box && { region: box, at: { x: box.x + box.width, y: box.y + box.height / 2 } };
      },
      move(_frame, from, to) {
        const next = scale + (to.x - from.x) * 1920 / 600;
        return Math.max(0.5, Math.min(1.5, Math.round(next * 20) / 20));
      },
    });
    const curve = Array.from({ length: 9 }, (_, i) => ({ frame: edge + i, value: progress(edge + i) }));
    return {
      objects, values, piece: { progress }, fps: 30, frames: 180, region, grips: panel.grips, moveGrip: panel.moveGrip,
      lanes: [
        { id: reveal.id, intervals: [{ from: start, end: edge }], grip: { frame: edge, edge: reveal.edge } },
        { id: ease.id, intervals: [{ from: edge, end: edge + 8 }], curve },
        { id: size.id, intervals: [{ from: edge, end }] },
        { id: snap.id, intervals: [{ from: edge, end: edge + 8 }], curve },
      ],
      magnets: Array.from({ length: 12 }, (_, i) => ({ frame: i * beatFrames, label: `Beat ${i + 1}`, kind: 'beat' })),
      moveEdge(id, frame) {
        if (id !== reveal.id) throw new Error(`Unknown fixture edge ${id}`);
        return { ...values, [id]: Math.max(0, Math.min(3, (Math.round(frame) - start) / beatFrames)) };
      },
    };
  },
};

/** The virtual round before the first landing. */
export const musicReelTuningRound: TuningRoundView = {
  state: 'available', original: { key: 'original', label: 'Original', values: initial }, takes: musicReelTuning.presets,
  current: { round: { project: '2026-10-demo-music-reel', subject: { kind: 'video', composition: 'music-reel' }, epoch: 'fixture-v1' }, revision: 0, values: initial },
};
