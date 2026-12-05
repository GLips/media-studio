// The storyboard resolves each scene against its driver: beats, a recording of its lines, or a fixed span.
// Beat scenes share one musical section. Landmarks check its recording and word cues follow their speech.
// Referencing a cue never changes a scene's length.

import { findSpokenPhrase } from '#lib/timing/voice/models/voice-words.ts';
import type { VoiceTake } from '#lib/timing/voice/models/voice-manifest.ts';
import { pickupBeatGrid, pickupTime, type MusicPickup } from './music-pickup.ts';
import { beatGrid as fitBeatGrid, steadyBeatGrid, type BeatGrid } from './beat-grid.ts';
import { DEFAULT_VIDEO_FORMAT } from '#lib/picture/frame/models/frame.ts';
import { timelineSceneMoments, type TimelineMoment } from './scene-moments.ts';

// ---------- the grid ----------

/** A track `studio music fit --bars` cut to the timeline: its beats, and its fit's downbeats, in seconds. */
export type FittedTrack = { bpm: number; beats: readonly number[]; duration: number; fit: { downbeats: readonly number[] } };

/**
 * The musical section's beats: backed by a fitted recording (which plays from the section's start, and against which
 * landmarks are checked), or tempo-only, for rhythm before there's any sound (landmarks stay pending).
 */
export type TimelineGrid =
  | { kind: 'recorded'; track: FittedTrack; pickup?: MusicPickup; steady: boolean; beats: BeatGrid; beatsPerBar: number }
  | { kind: 'tempo'; bpm: number; beats: BeatGrid; beatsPerBar: number };

/** Beats a bar when a grid names no meter: 4/4. */
export const DEFAULT_BEATS_PER_BAR = 4;

/**
 * A fitted recording's grid; `steady` fits one tempo and phase through its tracked beats (`beatGrid`'s). `beatsPerBar`
 * is its meter, which a score's `[bar, beat]` counts in.
 */
export function recordedGrid(track: FittedTrack, { steady = false, beatsPerBar = DEFAULT_BEATS_PER_BAR, pickup }: {
  steady?: boolean; beatsPerBar?: number; pickup?: MusicPickup;
} = {}): TimelineGrid {
  const grid = fitBeatGrid(track, { steady });
  return { kind: 'recorded', track, steady, beats: pickup ? pickupBeatGrid(grid, pickup, track.duration) : grid, beatsPerBar, pickup };
}

/** A grid at a fixed tempo, beat 0 `firstBeat` seconds into the section, `beatsPerBar` beats a bar. */
export const tempoGrid = (bpm: number, { firstBeat = 0, beatsPerBar = DEFAULT_BEATS_PER_BAR } = {}): TimelineGrid =>
  ({ kind: 'tempo', bpm, beats: steadyBeatGrid(bpm, firstBeat), beatsPerBar });

// ---------- the voice ----------

/** A project's recorded lines by id, in script order: a manifest's `voice`, as far as the timeline reads it. */
export type TimelineVoice = Readonly<Record<string, VoiceTake>>;

/**
 * A moment on the speech: where `phrase` (its `nth` occurrence, from 1) of `line` starts, or where the line itself
 * starts without one. Case and punctuation don't matter; a phrase the line doesn't say throws at load, naming the cue.
 */
export type SpeechCue<Line extends string = string> = { line: Line; phrase?: string; nth?: number; frames?: number };

// ---------- scenes ----------

/**
 * A moment in its own scene: a position (beats in a beat scene, seconds in any other), `'end'` (the scene's nominal
 * end), its picture cut-in (`{ at: 'cut' }`), another of its own cues, or a word of one of its lines; then `frames` more, the escape hatch for a flash a
 * frame or two long.
 */
export type SceneMoment<Line extends string = string> =
  | number | 'end' | { at: number | 'cut' | 'end'; frames?: number } | { after: string; frames?: number } | SpeechCue<Line>;

/** Where a move's end or a replay's end sits: a moment of the scene that declares it, or another scene's cue. */
export type MomentRef<Line extends string = string> = SceneMoment<Line> | { cue: string; frames?: number };

/** A move that keeps its length when a scene is lengthened: the retime runner holds it (retime.ts). */
export type MoveSpan<Line extends string = string> = { from: MomentRef<Line>; to: MomentRef<Line> };

type SceneOptions<Line extends string = string> = {
  cues?: Readonly<Record<string, SceneMoment<Line>>>;
  moves?: Readonly<Record<string, MoveSpan<Line>>>;
  /** Seconds the cut into this scene crossfades over, centred on the cut. Default 0: a hard cut. */
  crossfade?: number;
};

type BeatOptions<Line extends string = string> = SceneOptions<Line> & {
  /** For a scene that cuts in after its first beat, by how much: its picture takes over there, its beats count from 0. */
  cutIn?: number;
  /** Voiced lines played over the scene, each from the beat it starts on. Each must end by the scene's last beat. */
  lines?: Readonly<Record<Line, number>>;
};
type LinesOfBeatOptions<O> = O extends { lines?: infer L } ? keyof NonNullable<L> & string : never;

type VoiceOptions<Line extends string = string> = SceneOptions<Line> & {
  /** Seconds before the first line. Default 0.5. */
  lead?: number;
  /**
   * Seconds between lines. By default the pause the take left between two lines read one after the other, so they
   * play as read, else 0.35. A number sets every gap; `{ 'fix-b': 1.5 }` sets the gap before that line.
   */
  gap?: number | Readonly<Partial<Record<Line, number>>>;
  /** Seconds after the last line. Default 0.6. */
  tail?: number;
  /** The scene lasts at least this long. */
  min?: number;
};

export type BeatSpan = BeatOptions & { driver: 'beat'; beats: number };
export type FixedSpan = SceneOptions & { driver: 'fixed'; seconds: number };
export type VoiceSpan = VoiceOptions & { driver: 'voice'; lines: readonly string[] };
export type SceneSpan = BeatSpan | FixedSpan | VoiceSpan;

/**
 * A scene `beats` long on the timeline's `grid` (a bar of 4/4 is 4). Its cues are beats from its own beat 0, fractions
 * for off-beats: `beatSpan(4, { cues: { hit: 0, reveal: 2.5, stop: 'end' } })`, read in its binding as `clock.cues.hit`.
 */
export const beatSpan = <const O extends BeatOptions<LinesOfBeatOptions<O>> = {}>(beats: number, options?: O) =>
  ({ driver: 'beat', beats, ...options }) as { driver: 'beat'; beats: number } & O;

/** A scene `seconds` long, cut to neither voice nor beat; its cues are seconds from its start. */
export const fixedSpan = <const O extends SceneOptions<never> = {}>(seconds: number, options?: O) =>
  ({ driver: 'fixed', seconds, ...options }) as { driver: 'fixed'; seconds: number } & O;

/**
 * A voiced scene: `lead`, its lines as recorded with `gap` between, then `tail`, or `min` if that's longer. The speech
 * sets the length, from the timeline's `voice`, so a re-recorded line re-times the scene and every speech cue on it.
 */
export const voiceSpan = <const Line extends string, const O extends VoiceOptions<NoInfer<Line>> = {}>(lines: readonly Line[], options?: O) =>
  ({ driver: 'voice', lines, ...options }) as { driver: 'voice'; lines: readonly Line[] } & O;

// ---------- the timeline ----------

export type CueNamesOf<Span> = Span extends { cues?: infer C } ? keyof NonNullable<C> & string : never;
export type MoveNamesOf<Span> = Span extends { moves?: infer M } ? keyof NonNullable<M> & string : never;
/** Every line a timeline's scenes speak: the voice must record each. */
export type LinesOf<Scenes> = {
  [K in keyof Scenes]: Scenes[K] extends { driver: 'voice'; lines: readonly (infer L)[] } ? L : LinesOfBeatOptions<Scenes[K]>;
}[keyof Scenes] & string;
/** `'<scene>.<cue>'` for every cue: a misspelt one fails to compile. */
export type CueName<Scenes> = { [K in keyof Scenes & string]: `${K}.${CueNamesOf<Scenes[K]>}` }[keyof Scenes & string];

/** A replay: the scene that owns `to` plays the scene that owns `from`, so `from` lands on `to`, at `rate`. */
export type ReplaySpec<Cue extends string = string> = { from: Cue | { cue: Cue; frames: number }; to: Cue | { cue: Cue; frames: number }; rate?: number };

/** A cue that must fall on a downbeat of the fitted recording (`downbeat`: from 0, or negative from the last). */
export type Landmark<Cue extends string = string> = { name: string; cue: Cue; downbeat: number };

/** Replays, keyed by the replaying scene and the replay's name. */
export type ReplayTable<Scenes> = { readonly [K in keyof Scenes]?: Readonly<Record<string, ReplaySpec<CueName<Scenes>>>> };

export type TimelineSpec<Scenes extends Readonly<Record<string, SceneSpan>> = Readonly<Record<string, SceneSpan>>, Replays extends ReplayTable<Scenes> = ReplayTable<Scenes>> = {
  /** The frame rate every instant rounds to, and the video plays at. Default 30. */
  fps?: number;
  /** The musical section's beats. A timeline with no beat scene has none. */
  grid?: TimelineGrid;
  /** Frames a beat's cut or hit comes before the grid's beat: the tracker hears a hit late, and a picture on the beat leads its sound. Default 0. */
  pictureLeadFrames?: number;
  /** Seconds a placed sound trails the picture's event it marks, to land with the music's hit rather than flam. Default 0. */
  soundLagSeconds?: number;
  /** The recorded lines the scenes speak (audio/manifest.ts's `voice`), in script order. */
  voice?: Readonly<Record<LinesOf<Scenes>, VoiceTake>>;
  scenes: Scenes;
  replays?: Replays;
  /** Every recorded grid names the music's final hit (downbeat -1). Pending, unchecked, on a tempo-only grid. */
  landmarks?: readonly Landmark<CueName<Scenes>>[];
  /** The fade to black, in frames from the video's end (negative): e.g. `{ from: -9, to: -5 }`. */
  fade?: { from: number; to: number };
};

/** How far a landmark may sit from its downbeat: a steady grid against the tracker's downbeats, which wander. */
export const LANDMARK_TOLERANCE_SECONDS = 0.05;

/** A scene's frames, counted from the video's first frame (`ResolvedScene`) or from the scene's origin (`ResolvedSceneClock`). */
type SceneFrames<Cue extends string, Move extends string> = {
  /** Its cut (the video's first frame for the first scene), and the next scene's cut, or the video's end. */
  from: number;
  to: number;
  /** The frames it is on screen: its cut to the next, widened by a crossfade either side. */
  visible: { from: number; to: number };
  /** Its nominal end: the last beat's boundary, or its origin plus its length. */
  end: number;
  /** Each of its beats' hit frames, from beat 0, a pickup before its cut included; none off the grid. */
  beatFrames: readonly number[];
  /** The lines it plays, in order: each one's first frame and its length in seconds. */
  lines: readonly { id: string; frame: number; duration: number }[];
  cues: Readonly<Record<Cue, number>>;
  moves: Readonly<Record<Move, { from: number; to: number }>>;
};

type SceneFacts<Key extends string> = {
  id: Key;
  /** Its place in the timeline, from 1. */
  n: number;
  driver: SceneSpan['driver'];
  /** Seconds the cut into it crossfades over, centred on the cut; 0 for a hard cut. */
  crossfade: number;
  /** Its length in beats (a beat scene), or 0. */
  beats: number;
  /** Seconds per beat on the section's grid; 0 with no grid. */
  spb: number;
  /** The grid's meter, which a score's `[bar, beat]` counts in: 4 when the timeline's grid names none or it has no grid. */
  beatsPerBar: number;
  /** The timeline's frame rate: every frame here is one of these. */
  fps: number;
};

/**
 * One scene placed on the video, in video frames (each instant rounded once, then the picture lead taken off a musical
 * one): what `studio clock`, the checks and the tools read. The scene's own code gets its `ResolvedSceneClock` instead.
 */
export type ResolvedScene<Key extends string = string, Cue extends string = string, Move extends string = string> = SceneFacts<Key> & SceneFrames<Cue, Move> & {
  /** Its origin, its clock's frame 0: its beat 0, or where a non-musical scene starts. */
  origin: number;
};

declare const resolvedClock: unique symbol;

/**
 * The clock a scene's code draws on: its frames counted from its origin (its beat 0, or where a non-musical scene
 * starts), so nothing in it depends on where the video places the scene. Its cut is frame 0, but later for a scene
 * that cuts in after its first beat, and negative for a first scene with a pickup.
 */
export type ResolvedSceneClock<Key extends string = string, Cue extends string = string, Move extends string = string, AnyCue extends string = string> =
  SceneFacts<Key> & SceneFrames<Cue, Move> & {
    readonly [resolvedClock]: true;
    /** The frame its own beat `n` hits on, counted from its first beat; throws outside the frames it plays. */
    beat(n: number): number;
    /** Another scene's moment, on this scene's frames: may land before its cut or after its end. */
    cue(name: AnyCue): number;
  };

/** A replay resolved: on video frame `to`, the source's video frame `from` plays, and `rate` source frames a frame after. */
export type ResolvedReplay = { name: string; target: string; source: string; fromCue: string; toCue: string; from: number; to: number; rate: number };

type AnyScenes = Readonly<Record<string, SceneSpan>>;

/**
 * A recording placed on the video: the music from the musical section's start (none on a tempo-only grid), and each
 * voiced line on its first frame.
 */
export type TimelineAudio =
  | { kind: 'music'; track: FittedTrack; atSeconds: number; fromSeconds: number }
  | { kind: 'voice'; line: string; scene: string; frame: number; atSeconds: number; duration: number };

export type Timeline<Scenes extends AnyScenes = AnyScenes, Replays extends ReplayTable<Scenes> = ReplayTable<Scenes>> = {
  spec: TimelineSpec<Scenes, Replays>;
  fps: number;
  /** Seconds per beat on the grid; 0 with no grid. */
  spb: number;
  soundLagSeconds: number;
  /** Scene keys in order. */
  keys: readonly (keyof Scenes & string)[];
  /** Each scene where the video places it, in video frames. */
  scenes: readonly ResolvedScene<keyof Scenes & string>[];
  scene<K extends keyof Scenes & string>(key: K): ResolvedScene<K, CueNamesOf<Scenes[K]>, MoveNamesOf<Scenes[K]>>;
  /** The clock scene `key`'s code draws on, in frames from its origin. */
  clock<K extends keyof Scenes & string>(key: K): ResolvedSceneClock<K, CueNamesOf<Scenes[K]>, MoveNamesOf<Scenes[K]>, CueName<Scenes>>;
  cue(name: CueName<Scenes>): number;
  replays: readonly ResolvedReplay[];
  audio: readonly TimelineAudio[];
  /** Each landmark's cue: its frame, and its beat of the musical section (where a re-fit must put its downbeat). */
  landmarks: readonly { name: string; cue: string; downbeat: number; frame: number; beat: number; status: 'checked' | 'pending' }[];
  /** The video's last frame, exclusive: the last scene's end, or the recording's, whichever is later. */
  end: number;
  fade: { from: number; to: number };
  /** The grid's beat at `frame`, as a fraction: whole on each hit frame. For a beat counter, not for timing. */
  beatAtFrame(frame: number): number;
  /** Every beat's hit frame inside the video, pickup beats included. */
  beatFrames: readonly number[];
  /** The fitted recording's downbeats that are among `beatFrames`; none on a tempo-only grid, which has no bars of its own. */
  downbeatFrames: readonly number[];
  /** Which beat of the music's own bar each beat scene cuts in on, 1 being its downbeat; null off the section. */
  musicBeats: readonly (number | null)[];
};

// An instant is a sum of hundredths of a second, so one on a half frame can land a hair either side of it, and a
// scene a second longer would move what follows by 29 or 31 frames. Snapped to a millionth first, a half frame rounds up.
const roundFrame = (frames: number) => Math.round(Number(frames.toFixed(6)));

/** Resolves a timeline, or throws where it contradicts itself or its recordings. */
export function defineTimeline<const Scenes extends AnyScenes, const Replays extends ReplayTable<Scenes> = {}>(
  spec: TimelineSpec<Scenes, Replays> & {
    landmarks?: NoInfer<TimelineSpec<Scenes>['landmarks']>;
    voice?: NoInfer<TimelineSpec<Scenes>['voice']>;
  },
): Timeline<Scenes, Replays> {
  const fps = spec.fps ?? DEFAULT_VIDEO_FORMAT.fps;
  if (!(Number.isInteger(fps) && fps > 0)) throw new Error(`the timeline's fps is ${fps}: give it a whole number of frames a second`);
  const keys = Object.keys(spec.scenes) as (keyof Scenes & string)[];
  const spans = keys.map((key) => spec.scenes[key]);
  if (!keys.length) throw new Error('the timeline has no scenes');
  spans.forEach((span, k) => checkSpan(keys[k], span));
  const musical = spans.flatMap((span, k) => (span.driver === 'beat' ? [k] : []));
  if (musical.length && musical.at(-1)! - musical[0] + 1 !== musical.length) {
    const inside = keys.find((_, k) => k > musical[0] && k < musical.at(-1)! && spans[k].driver !== 'beat');
    throw new Error(`scene ${inside} (${spans[keys.indexOf(inside!)].driver}Span) sits inside the musical section: `
      + 'it would push the later beat scenes off their beats. Make it a beatSpan, or move it outside the section');
  }
  if (musical.length && !spec.grid) throw new Error(`scene ${keys[musical[0]]} is a beatSpan, but the timeline has no grid: give it a recordedGrid or tempoGrid`);
  const meter = spec.grid?.beatsPerBar;
  if (meter !== undefined && !(Number.isInteger(meter) && meter > 0)) throw new Error(`the grid's beatsPerBar is ${meter}: give it a whole number of beats, 1 or more`);

  // The voice: each line spoken in one scene only, and the voice scenes laid out as read.
  const voice: TimelineVoice = spec.voice ?? {};
  const scriptOrder = Object.keys(voice);
  const speaker = new Map<string, string>();
  const takeOf = (k: number, id: string): VoiceTake => {
    const take = voice[id];
    if (!take) throw new Error(`scene ${keys[k]} speaks line ${id}, which the timeline's voice has no take of`);
    if (!(take.duration > 0)) throw new Error(`line ${id} lasts ${take.duration} s`);
    const owner = speaker.get(id);
    if (owner !== undefined) throw new Error(`line ${id} is spoken in scene ${owner} and again in ${keys[k]}`);
    speaker.set(id, keys[k]);
    return take;
  };
  const voiceLayouts = spans.map((span, k) => (span.driver === 'voice' ? layVoiceLines(span, (id) => takeOf(k, id), scriptOrder) : undefined));
  const secondsOf = (k: number) => {
    const span = spans[k];
    return span.driver === 'fixed' ? span.seconds : span.driver === 'voice' ? voiceLayouts[k]!.seconds : 0;
  };

  // Seconds, then frames: each instant rounded once. A musical instant leads by the picture lead.
  const grid = spec.grid?.beats;
  const lead = spec.pictureLeadFrames ?? 0;
  const nonMusicalBefore = (k: number) => spans.slice(0, k).reduce((sum, _, i) => sum + secondsOf(i), 0);
  const sectionStart = musical.length ? nonMusicalBefore(musical[0]) : 0;
  const startBeat = spans.map((_, k) => spans.slice(musical[0] ?? 0, k).reduce((sum, span) => sum + (span.driver === 'beat' ? span.beats : 0), 0));
  const gridSeconds = (beat: number) => sectionStart + grid!.at(beat);
  const beatFrame = (beat: number) => roundFrame(gridSeconds(beat) * fps) - lead;
  const plainFrame = (seconds: number) => roundFrame(seconds * fps);
  const lastBeat = musical.length ? startBeat[musical.at(-1)!] + (spans[musical.at(-1)!] as BeatSpan).beats : 0;
  const sectionEnd = musical.length ? gridSeconds(lastBeat) : 0;
  const after = (k: number) => musical.length > 0 && k > musical.at(-1)!;
  // A scene after the music counts from the last beat's frame, lead and all, so it cuts in where the music's last scene ends.
  const secondsFrame = (k: number, seconds: number) => (after(k) ? beatFrame(lastBeat) + plainFrame(seconds - sectionEnd) : plainFrame(seconds));
  const startSeconds = spans.map((_, k) => (after(k) ? sectionEnd + nonMusicalBefore(k) - nonMusicalBefore(musical[0]) : nonMusicalBefore(k)));
  const origins = spans.map((span, k) => (span.driver === 'beat' ? beatFrame(startBeat[k]) : secondsFrame(k, startSeconds[k])));
  const ends = spans.map((span, k) => (span.driver === 'beat' ? beatFrame(startBeat[k] + span.beats) : secondsFrame(k, startSeconds[k] + secondsOf(k))));
  // Each scene's lines on the video: a voice scene's as laid out, a beat scene's from their beats, which they must fit
  // inside. Speech is sound, so it takes no picture lead.
  const placedLines = spans.map((span, k) => {
    if (span.driver === 'voice') {
      return voiceLayouts[k]!.lines.map(({ id, offset, take }) => ({ id, seconds: startSeconds[k] + offset, take }));
    }
    if (span.driver !== 'beat') return [];
    return Object.entries(span.lines ?? {}).map(([id, at]) => {
      const take = takeOf(k, id), seconds = gridSeconds(startBeat[k] + at), over = seconds + take.duration - gridSeconds(startBeat[k] + span.beats);
      if (!(at >= 0) || over > 1e-9) {
        throw new Error(`line ${id} (${take.duration.toFixed(2)} s from beat ${at}) runs ${over.toFixed(2)} s past scene ${keys[k]}'s last beat: `
          + 'give the scene more beats, start the line earlier, or re-read it shorter');
      }
      return { id, seconds, take };
    });
  });
  const speechFrame = (k: number, seconds: number) => (spans[k].driver === 'beat' ? plainFrame(seconds) : secondsFrame(k, seconds));
  const recordingEnd = spec.grid?.kind === 'recorded' && musical.length ? plainFrame(sectionStart + pickupTime(spec.grid.track.duration, spec.grid.pickup)) : 0;
  // The video runs until its last word has sounded, so a line read past its scene's length still has a picture under it.
  const spokenEnd = Math.max(0, ...placedLines.flatMap((lines, k) => lines.map(({ seconds, take }) => Math.ceil(speechFrame(k, seconds) + take.duration * fps))));
  const end = Math.max(ends.at(-1)!, recordingEnd, spokenEnd);
  const cuts = spans.map((span, k) => {
    if (k === 0) return 0;
    if (k === musical[0]) return plainFrame(sectionStart);
    return span.driver === 'beat' ? beatFrame(startBeat[k] + (span.cutIn ?? 0)) : origins[k];
  });
  const nexts = cuts.map((_, k) => cuts[k + 1] ?? end);
  for (let k = 1; k < cuts.length; k++) if (cuts[k] <= cuts[k - 1]) throw new Error(`scene ${keys[k]} cuts in on frame ${cuts[k]}, not after ${keys[k - 1]}'s ${cuts[k - 1]}`);
  const halfFade = (k: number) => (spans[k]?.crossfade ?? 0) * fps / 2;

  const spokenAt = (k: number, cue: SpeechCue, name: string) => {
    const line = placedLines[k].find((placed) => placed.id === cue.line);
    if (!line) throw new Error(`speech cue ${name}: scene ${keys[k]} doesn't speak line ${cue.line}`);
    if (cue.phrase === undefined) return speechFrame(k, line.seconds);
    try {
      return speechFrame(k, line.seconds + findSpokenPhrase(line.take.words, cue.phrase, cue.nth).start);
    } catch (error) {
      throw new Error(`speech cue ${name} on line ${cue.line}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  };

  // Cues, each in its own scene; `after` another of its own, with cycles refused.
  const cueFrames = new Map<string, number>();
  const ownMoment = (k: number, moment: SceneMoment, chain: readonly string[]): number => {
    const span = spans[k];
    if (typeof moment === 'object' && 'after' in moment) return ownCue(k, moment.after, chain) + (moment.frames ?? 0);
    if (typeof moment === 'object' && 'line' in moment) return spokenAt(k, moment, chain.at(-1) ?? `in scene ${keys[k]}`) + (moment.frames ?? 0);
    const { at, frames = 0 } = typeof moment === 'object' ? moment : { at: moment };
    if (at === 'cut') return cuts[k] + frames;
    if (at === 'end') return ends[k] + frames;
    return (span.driver === 'beat' ? beatFrame(startBeat[k] + at) : secondsFrame(k, startSeconds[k] + at)) + frames;
  };
  const ownCue = (k: number, name: string, chain: readonly string[] = []): number => {
    const qualified = `${keys[k]}.${name}`;
    const known = cueFrames.get(qualified);
    if (known !== undefined) return known;
    if (chain.includes(qualified)) throw new Error(`cues ${[...chain, qualified].join(' → ')} form a cycle`);
    const moment = spans[k].cues?.[name];
    if (moment === undefined) throw new Error(`no cue ${qualified}`);
    const frame = ownMoment(k, moment, [...chain, qualified]);
    cueFrames.set(qualified, frame);
    return frame;
  };
  const indexOf = (key: string) => {
    const k = keys.indexOf(key);
    if (k < 0) throw new Error(`no scene ${key}: the timeline has ${keys.join(', ')}`);
    return k;
  };
  const cue = (name: string) => {
    const dot = name.lastIndexOf('.');
    if (dot < 0) throw new Error(`cue ${name} isn't qualified: name it <scene>.<cue>`);
    return ownCue(indexOf(name.slice(0, dot)), name.slice(dot + 1));
  };
  spans.forEach((span, k) => Object.keys(span.cues ?? {}).forEach((name) => ownCue(k, name)));
  const refFrame = (k: number, ref: MomentRef) =>
    (typeof ref === 'object' && 'cue' in ref ? cue(ref.cue) + (ref.frames ?? 0) : ownMoment(k, ref, []));

  const placed = spans.map((span, k): ResolvedScene<keyof Scenes & string> => ({
    id: keys[k], n: k + 1, driver: span.driver, origin: origins[k], from: cuts[k], to: nexts[k], end: ends[k],
    visible: { from: Math.floor(cuts[k] - halfFade(k)), to: Math.ceil(nexts[k] + halfFade(k + 1)) }, crossfade: span.crossfade ?? 0,
    beats: span.driver === 'beat' ? span.beats : 0, spb: grid?.spb ?? 0, beatsPerBar: spec.grid?.beatsPerBar ?? DEFAULT_BEATS_PER_BAR, fps,
    cues: Object.fromEntries(Object.keys(span.cues ?? {}).map((name) => [name, ownCue(k, name)])),
    moves: Object.fromEntries(Object.entries(span.moves ?? {}).map(([name, move]) => [name, { from: refFrame(k, move.from), to: refFrame(k, move.to) }])),
    beatFrames: span.driver === 'beat' ? Array.from({ length: span.beats }, (_, n) => beatFrame(startBeat[k] + n)) : [],
    lines: placedLines[k].map(({ id, seconds, take }) => ({ id, frame: speechFrame(k, seconds), duration: take.duration })),
  }));

  // Each scene's clock: its placement with every frame taken from its origin, rounded instants and all, so a frame
  // on the clock is exactly the video's frame less the origin.
  const clocks = placed.map((scene, k) => {
    const span = spans[k], local = (frame: number) => frame - scene.origin;
    const beat = (n: number) => {
      if (span.driver !== 'beat') throw new Error(`scene ${keys[k]} is a ${span.driver}Span: it has no beats`);
      const frame = beatFrame(startBeat[k] + n);
      // The first scene's pickup beats may fall before the video starts: no other scene's beats are there.
      if ((k > 0 && frame < cuts[k]) || frame > nexts[k]) {
        throw new Error(`scene ${keys[k]}'s beat ${n} (frame ${local(frame)}) is outside the scene (frames ${local(cuts[k])}–${local(nexts[k])}): `
          + 'reach another scene\'s moment through its cue');
      }
      return local(frame);
    };
    const { origin: _, ...facts } = scene;
    return {
      ...facts, from: local(scene.from), to: local(scene.to), end: local(scene.end),
      visible: { from: local(scene.visible.from), to: local(scene.visible.to) },
      cues: Object.fromEntries(Object.entries(scene.cues).map(([name, frame]) => [name, local(frame)])),
      moves: Object.fromEntries(Object.entries(scene.moves).map(([name, move]) => {
        const { from, to } = move;
        return [name, { from: local(from), to: local(to) }];
      })),
      beatFrames: scene.beatFrames.map(local), lines: scene.lines.map((line) => ({ ...line, frame: local(line.frame) })),
      beat, cue: (name: string) => local(cue(name)),
    } as unknown as ResolvedSceneClock<keyof Scenes & string>;
  });

  const replays = Object.entries(spec.replays ?? {}).flatMap(([target, table]) => {
    indexOf(target);
    return Object.entries(table as Record<string, ReplaySpec>).map(([name, replay]): ResolvedReplay => {
      const end = (ref: ReplaySpec['from']) => (typeof ref === 'string' ? { cue: ref, frames: 0 } : ref);
      const from = end(replay.from), to = end(replay.to);
      const source = from.cue.slice(0, from.cue.lastIndexOf('.'));
      if (to.cue.slice(0, to.cue.lastIndexOf('.')) !== target) throw new Error(`replay ${target}.${name} lands on ${to.cue}, not a cue of ${target}`);
      if (source === target) throw new Error(`replay ${target}.${name} replays its own scene`);
      indexOf(source);
      return { name, target, source, fromCue: from.cue, toCue: to.cue, from: cue(from.cue) + from.frames, to: cue(to.cue) + to.frames, rate: replay.rate ?? 1 };
    });
  });

  // A landmark is a musical instant: its cue's beat of the section, before any frame rounding.
  const landmarkBeat = (name: string) => {
    const dot = name.lastIndexOf('.'), k = indexOf(name.slice(0, dot)), span = spans[k];
    const moment = span.cues?.[name.slice(dot + 1)];
    if (span.driver !== 'beat' || moment === undefined) throw new Error(`landmark cue ${name} isn't a cue of a beat scene`);
    const at = typeof moment === 'object' ? ('at' in moment ? moment.at : undefined) : moment;
    if (at === undefined || at === 'cut' || (typeof moment === 'object' && moment.frames)) throw new Error(`landmark cue ${name} must sit on a beat, not a frame offset`);
    return startBeat[k] + (at === 'end' ? span.beats : at);
  };
  const landmarks = (spec.landmarks ?? []).map((mark) => ({
    name: mark.name, cue: mark.cue, downbeat: mark.downbeat, frame: cue(mark.cue), beat: landmarkBeat(mark.cue),
    status: spec.grid?.kind === 'recorded' ? 'checked' as const : 'pending' as const,
  }));
  if (spec.grid?.kind === 'recorded') checkLandmarks(landmarks, spec.grid);

  const beatAtFrame = (frame: number) => {
    if (!grid) throw new Error('the timeline has no grid, so no beats');
    return grid.beatOf((frame + lead) / fps - sectionStart);
  };
  const beatFrames: number[] = [];
  if (musical.length) {
    for (let n = Math.floor(beatAtFrame(0)); beatFrame(n) < end; n++) if (beatFrame(n) >= 0) beatFrames.push(beatFrame(n));
  }
  // The tracker's downbeats wander off a steady grid by up to a quarter beat, so each is taken as its nearest beat.
  const recording = spec.grid?.kind === 'recorded' ? spec.grid : undefined;
  const downbeats = recording ? recording.track.fit.downbeats.map(t => Math.round(recording.beats.beatOf(pickupTime(t, recording.pickup)))) : [];
  const musicBeatOf = (beat: number) => {
    const on = downbeats.filter((d) => d <= beat + 0.1).at(-1);
    return on === undefined ? null : Math.round((beat - on + 1) * 4) / 4;
  };
  const downbeatFrames = downbeats.map(beatFrame).filter((frame) => beatFrames.includes(frame));

  return {
    spec, fps, spb: grid?.spb ?? 0, soundLagSeconds: spec.soundLagSeconds ?? 0, keys,
    scenes: placed, scene: (key) => placed[indexOf(key)] as never, clock: (key) => clocks[indexOf(key)] as never, cue: (name) => cue(name), replays,
    audio: [
      ...(recording && musical.length ? [{ kind: 'music' as const, track: recording.track,
        atSeconds: sectionStart + (recording.pickup?.seconds ?? 0), fromSeconds: recording.pickup?.sourceSeconds ?? 0 }] : []),
      ...placed.flatMap((scene) => scene.lines.map(({ id, frame, duration }) => ({
        kind: 'voice' as const, line: id, scene: scene.id, frame, atSeconds: frame / fps, duration,
      }))),
    ],
    landmarks, end, fade: { from: end + (spec.fade?.from ?? 0), to: end + (spec.fade?.to ?? 0) }, beatAtFrame, beatFrames, downbeatFrames,
    musicBeats: spans.map((span, k) => (span.driver === 'beat' ? musicBeatOf(startBeat[k] + (span.cutIn ?? 0)) : null)),
  };
}

function checkSpan(key: string, span: SceneSpan) {
  if (!['beat', 'fixed', 'voice'].includes(span.driver)) throw new Error(`scene ${key}: no driver ${String(span.driver)}; use beatSpan, fixedSpan or voiceSpan`);
  if (span.driver === 'voice') {
    if (!span.lines.length) throw new Error(`scene ${key} is a voiceSpan with no lines: give it a line, or make it a fixedSpan`);
    const gaps = typeof span.gap === 'object' ? span.gap as Readonly<Record<string, number>> : {};
    for (const id of Object.keys(gaps)) if (!span.lines.slice(1).includes(id)) throw new Error(`scene ${key}: gap before ${id}, which isn't one of its lines after the first`);
    const lengths = { lead: span.lead, tail: span.tail, min: span.min, ...(typeof span.gap === 'number' ? { gap: span.gap } : gaps) };
    for (const [name, value] of Object.entries(lengths)) {
      if (value !== undefined && !(Number.isFinite(value) && value >= 0)) throw new Error(`scene ${key}: ${name} is ${value}`);
    }
    return;
  }
  const length = span.driver === 'beat' ? span.beats : span.seconds;
  if (!(length > 0)) throw new Error(`scene ${key} is ${length} ${span.driver === 'beat' ? 'beats' : 'seconds'} long`);
  if (span.driver === 'beat' && span.cutIn !== undefined && !(span.cutIn >= 0 && span.cutIn < span.beats)) {
    throw new Error(`scene ${key} cuts in on beat ${span.cutIn}, outside its ${span.beats}`);
  }
}

/** A voice scene laid out from its origin as it was read: each line's offset in seconds, and the scene's length. */
function layVoiceLines(span: VoiceSpan, takeOf: (id: string) => VoiceTake, scriptOrder: readonly string[]) {
  const { lead = 0.5, tail = 0.6, min = 0, gap } = span;
  let cursor = lead;
  const lines = span.lines.map((id, j) => {
    const take = takeOf(id);
    if (j > 0) {
      // The take's pause belongs only between two lines read one after the other.
      const readAfterPrevious = scriptOrder[scriptOrder.indexOf(id) - 1] === span.lines[j - 1];
      const set = typeof gap === 'number' ? gap : (gap as Readonly<Record<string, number>> | undefined)?.[id];
      cursor += set ?? (readAfterPrevious ? take.pauseBefore : null) ?? 0.35;
    }
    const line = { id, offset: cursor, take };
    cursor += take.duration;
    return line;
  });
  return { lines, seconds: Math.max(cursor + tail, min) };
}

// The music is a recording, re-cut only in whole bars (`studio music fit --bars`), so a scene lengthened in the timeline
// needs the music re-fitted to match, or the video ends over the wrong bar of it.
function checkLandmarks(landmarks: Timeline['landmarks'], grid: Extract<TimelineGrid, { kind: 'recorded' }>) {
  const downbeats = grid.track.fit.downbeats.map(t => pickupTime(t, grid.pickup));
  const onFinalHit = landmarks.some((mark) => mark.downbeat === -1 || mark.downbeat === downbeats.length - 1);
  if (!onFinalHit) throw new Error('no landmark names the music\'s final hit (downbeat -1): add one, so a timeline that outruns the music fails');
  for (const mark of landmarks) {
    const at = downbeats.at(mark.downbeat);
    if (at === undefined) throw new Error(`landmark ${mark.name} names downbeat ${mark.downbeat}; the fit has ${downbeats.length}`);
    const seconds = grid.beats.at(mark.beat);
    if (Math.abs(seconds - at) > LANDMARK_TOLERANCE_SECONDS) {
      throw new Error(`the timeline puts ${mark.name} (${mark.cue}) at ${seconds.toFixed(2)} s of the recording, but the music's is at ${at} s: `
        + 're-fit it with studio music fit --bars, or change the timeline');
    }
  }
}

/**
 * The resolved timeline as `studio clock` prints it, for tools that don't import TypeScript: each scene's frames (as
 * `bars`, the name the tools read), every beat's frame, each cue's, the replays, landmarks, music and voiced lines, the
 * fade and the end. `to` and `end` are exclusive.
 */
export type TimelineClockTable = {
  fps: number;
  end: number;
  fade: { from: number; to: number };
  beats: number[];
  /** The music's downbeats among `beats`: none on a tempo-only grid. */
  downbeats: number[];
  bars: {
    n: number; id: string; driver: SceneSpan['driver']; origin: number; from: number; to: number; visible: { from: number; to: number };
    beats: number; beatFrames: number[]; musicBeat: number | null;
    /** Its cues, the replays landing in it, its landmarks and its lines, in frame order and the plan's words. */
    moments: TimelineMoment[];
  }[];
  cues: Record<string, number>;
  replays: ResolvedReplay[];
  landmarks: Timeline['landmarks'][number][];
  audio: ({ kind: 'music'; atSeconds: number; fromSeconds?: number } | Omit<Extract<TimelineAudio, { kind: 'voice' }>, 'atSeconds'>)[];
};

export function timelineClockTable(timeline: Timeline): TimelineClockTable {
  const moments = timelineSceneMoments(timeline);
  return {
    fps: timeline.fps, end: timeline.end, fade: timeline.fade, beats: [...timeline.beatFrames], downbeats: [...timeline.downbeatFrames],
    bars: timeline.scenes.map((scene, k) => ({
      n: scene.n, id: scene.id, driver: scene.driver, origin: scene.origin, from: scene.from, to: scene.to, visible: scene.visible,
      beats: scene.beats, beatFrames: [...scene.beatFrames], musicBeat: timeline.musicBeats[k], moments: [...moments[k].moments],
    })),
    cues: Object.fromEntries(timeline.scenes.flatMap((scene) => Object.entries(scene.cues as Record<string, number>).map(([name, frame]) => [`${scene.id}.${name}`, frame]))),
    replays: [...timeline.replays], landmarks: [...timeline.landmarks],
    audio: timeline.audio.map((placed) => (placed.kind === 'music' ? { kind: placed.kind, atSeconds: placed.atSeconds, ...(placed.fromSeconds && { fromSeconds: placed.fromSeconds }) } : { kind: placed.kind, line: placed.line, scene: placed.scene, frame: placed.frame, duration: placed.duration })),
  };
}
