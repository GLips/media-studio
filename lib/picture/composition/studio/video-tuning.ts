import { propertyPictureInputs, validatePropertyGraph, type PerformanceBindings, type DirectablePart } from '#lib/platform/tuning/models/tuning-object.ts';
import { canonicalTuningValues } from '#lib/platform/tuning/models/tuning-values.ts';
import type { ResolvedTuning, Tuning, TuningJson, TuningKnob, TuningSubject, TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { previsSpan } from '#lib/picture/video/studio/video-timeline-report.ts';
import type { Timeline } from '#lib/timing/timeline/models/timeline.ts';
import { timingEdgeOf, tuningMomentFrame } from '#lib/timing/storyboard/models/timing-edge.ts';
import { tuningGroups } from '#lib/platform/tuning/models/tuning-groups.ts';
import { laidVideoOf, videoFormatOf, type VideoDef } from '#lib/picture/video/studio/video.ts';

/** An exact project-relative artifact path. A video binding also supplies the source-only project review. */
export type VideoTuningBinding = { subject: Exclude<TuningSubject, { kind: 'still' }>; path: string };
export type VideoTuning = Tuning<VideoDef> & { bindings: readonly VideoTuningBinding[] };
export type VideoTuningSource = { default?: VideoDef | null; tuning?: VideoTuning };
type Controls = <T extends TuningJson>(knob: TuningKnob<T>) => T;
type Inspection = PerformanceBindings & Pick<ResolvedTuning<VideoDef>, 'beats' | 'pictureHistory' | 'pictureInputs' | 'lanes' | 'tracks' | 'breakages' | 'samplePose' | 'region' | 'grips' | 'moveGrip'>;

function sameSubject(a: TuningSubject, b: VideoTuningBinding['subject']) {
  if (a.kind === 'still' || a.kind !== b.kind || a.composition !== b.composition) return false;
  if (a.kind === 'blockout') return b.kind === 'blockout' && a.scene === b.scene;
  if (a.kind !== 'frame' || b.kind !== 'frame') return true;
  const l = a.at, r = b.at;
  return l.scene === r.scene && (l.offsetFrames ?? 0) === (r.offsetFrames ?? 0)
    && ('cue' in l ? 'cue' in r && l.cue === r.cue : 'edge' in r && l.edge === r.edge);
}

function movingCue(timeline: Timeline, moving: Set<string>, scene: string, cue: string): boolean {
  if (moving.has(`${scene}.${cue}`)) return true;
  const moment = timeline.spec.scenes[scene].cues?.[cue];
  return typeof moment === 'object' && 'after' in moment && movingCue(timeline, moving, scene, moment.after);
}

/** A project builds its video from typed knob reads. Lane intervals default to each authored span on that video. */
export function defineVideoTuning(options: {
  objects: readonly DirectablePart[]; bindings: readonly VideoTuningBinding[]; presets?: readonly TuningTake[]; migrate?: (saved: TuningValues) => TuningValues;
  build(read: Controls, subject: TuningSubject): VideoDef;
  inspect?(piece: VideoDef, read: Controls, values: TuningValues, lanes: Inspection['lanes'], subject: TuningSubject): Partial<Inspection>;
}): VideoTuning {
  const { objects, groups, knobs } = tuningGroups(options.objects);
  const resolutions = new WeakMap<TuningValues, { subject: VideoTuningBinding['subject']; candidate: ResolvedTuning<VideoDef> }>();
  return {
    bindings: options.bindings, groups, knobs, objects, migrate: options.migrate, presets: options.presets ?? [],
    resolve(subject, input) {
      if (subject.kind === 'still' || !options.bindings.some(binding => sameSubject(subject, binding.subject))) throw new Error('No project tuning binding for this subject');
      const cached = resolutions.get(input);
      if (cached && sameSubject(subject, cached.subject)) return cached.candidate;
      const values = canonicalTuningValues(knobs, input);
      const read: Controls = knob => {
        const value = values[knob.id];
        if (!knob.editor.validate(value)) throw new Error(`Invalid value for ${knob.id}`);
        return value;
      };
      const piece = options.build(read, subject), { timeline } = piece;
      const lanes = knobs.map(knob => {
        const intervals = knob.placements.flatMap(({ spans }) => (spans ?? []).map(span => ({
          from: tuningMomentFrame(timeline, span.from), end: tuningMomentFrame(timeline, span.to),
        }))).filter((interval, i, all) => all.findIndex(other => other.from === interval.from && other.end === interval.end) === i);
        const binding = timingEdgeOf(knob);
        if (!binding) return { id: knob.id, intervals };
        const { edge } = binding, frame = tuningMomentFrame(timeline, edge.span[edge.grip]);
        const setting = values[knob.id];
        const bounds = typeof setting === 'number' ? binding.bounds?.(timeline, setting, piece.storyboard.target?.max) : undefined;
        if (bounds && typeof setting === 'number' && (setting < bounds.min - 1e-8 || (!bounds.extend && setting > bounds.max + 1e-8))) {
          throw new Error(`Timing control ${knob.id} is outside its available span (${bounds.min}–${bounds.max} ${knob.unit})`);
        }
        if (binding.sectionSeconds) {
          const frames = frame - tuningMomentFrame(timeline, edge.span.from);
          const seconds = values[knob.id];
          if (typeof seconds !== 'number' || Math.abs(frames - seconds * timeline.fps) > 1) {
            throw new Error(`Section "${knob.label}" resolved to ${frames / timeline.fps} s. Its fill must produce the requested ${JSON.stringify(seconds)} s on the storyboard.`);
          }
        }
        return { id: knob.id, intervals, grip: { frame, edge, bounds } };
      });
      const inspection = options.inspect?.(piece, read, values, lanes, subject);
      const moving = new Set((inspection?.lanes ?? lanes).flatMap(lane => {
        const edge = lane.grip?.edge, moment = edge && edge.span[edge.grip];
        return moment && 'cue' in moment ? [`${moment.scene}.${moment.cue}`] : [];
      }));
      const candidate: ResolvedTuning<VideoDef> = {
        piece, fps: timeline.fps, frames: laidVideoOf(piece).frames, lanes,
        magnets: [
          ...timeline.scenes.flatMap(scene => scene.lines.flatMap(line => piece.voice[line.id].words.map(word => ({
            frame: line.frame + Math.round(word.start * timeline.fps), label: word.text, kind: 'word' as const,
          })))),
          ...timeline.beatFrames.map((frame, i) => ({ frame, label: `Beat ${i + 1}`, kind: 'beat' as const })),
          ...timeline.scenes.flatMap(scene => Object.entries(scene.cues).filter(([cue]) => !movingCue(timeline, moving, scene.id, cue)).map(([cue, frame]) => ({ frame, label: `${scene.id}.${cue}`, kind: 'cue' as const }))),
        ],
        region: () => null, grips: () => [], moveGrip: () => { throw new Error('No canvas grip'); },
        moveEdge(id, frame) {
          const knob = knobs.find(k => k.id === id), binding = knob && timingEdgeOf(knob), current = values[id];
          if (!binding || typeof current !== 'number') throw new Error(`No timing edge for ${id}`);
          return { ...values, [id]: binding.valueAtFrame(timeline, frame, current, piece.storyboard.target?.max) };
        },
        ...inspection,
      };
      candidate.values = values;
      candidate.objects = objects;
      validatePropertyGraph(knobs, candidate);
      const bound = new Map([...candidate.propertyTracks ?? [], ...candidate.actionStrips ?? [], ...candidate.eventTracks ?? []].map(p => [p.id,p]));
      candidate.lanes = candidate.lanes.map(lane => {
        const appearance = bound.get(lane.id);
        return appearance && !lane.intervals.length ? {...lane,intervals:[{from:appearance.from,end:appearance.end}]} : lane;
      });
      const signature = propertyPictureInputs(values, candidate, candidate.lanes);
      candidate.pictureInputs ??= frame => JSON.stringify([frame, signature(frame), ...(candidate.pictureHistory?.(frame) ?? []).map(signature)]);
      const tracks = candidate.propertyTracks ?? [], previous = candidate.grips, move = candidate.moveGrip;
      candidate.grips = frame => [...previous(frame), ...tracks.flatMap(p => p.grip(frame) ?? [])];
      candidate.moveGrip = (grip, frame, from, to) => tracks.find(p => p.id === grip.knob)?.move(frame,to) ?? move(grip,frame,from,to);
      resolutions.set(input, { subject, candidate });
      return candidate;
    },
  };
}

/** One resolution for playback, metadata and frame readback. Without tuning input the ordinary export plays. */
export function resolveCompositionVideo(source: VideoTuningSource, subject: TuningSubject, tuningValues?: TuningValues): VideoDef {
  if (!source.default) throw new Error('Project has no video');
  if (tuningValues === undefined) return source.default;
  if (!source.tuning) throw new Error('Project has no tuning declaration');
  if (subject.kind === 'still') throw new Error('Expected a video-backed tuning subject');
  return source.tuning.resolve(subject, tuningValues).piece;
}

/** A declared frame follows its cue each time values change, inclusive of the last playable frame. */
export function proofFrame(video: VideoDef, subject: Extract<TuningSubject, { kind: 'frame' }>): number {
  return Math.max(0, Math.min(video.timeline.end - 1, tuningMomentFrame(video.timeline, subject.at)));
}

/** Geometry and clock for both the Player and selectComposition. Proofs retain the candidate clock for Freeze. */
export function compositionVideoFormat(video: VideoDef, subject?: TuningSubject) {
  const { width, height, fps } = videoFormatOf(video), timeline = laidVideoOf(video);
  const frames = subject?.kind === 'blockout' ? previsSpan(timeline, subject.scene).duration * fps : timeline.frames;
  return { width, height, fps, durationInFrames: Math.max(1, frames) };
}
