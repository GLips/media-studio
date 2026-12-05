// mix.ts: the levels of the voice and the music bed. Pure.
//
// Levels are loudness, not gain: every voice line is brought to VOICE_LUFS, and music is set in LU relative to the
// voice, so a quiet track and a hot one sit the same under the same words. Sources are only ever turned down, never
// boosted, so a source must be at least as loud as its target; lib/output/render/engine/render-pipeline.ts then lifts
// the finished mix to delivery loudness in one pass.
import { DEFAULT_VIDEO_FORMAT } from '#lib/picture/frame/models/frame.ts';
import type { MusicPickup } from '#lib/timing/timeline/models/music-pickup.ts';
import type { LibraryVoiceSound } from '#lib/timing/voice/models/recorded-speech.ts';

/** Where every voice line sits in the mix, before mastering. Below every TTS line we've had (−11 to −16 LUFS). */
export const VOICE_LUFS = -20;

export const dbToGain = (db: number) => 10 ** (db / 20);

const quarterSine = (x: number) => Math.sin((Math.PI / 2) * Math.min(1, Math.max(0, x)));

/**
 * A recorded line's gain `t` seconds into its `duration`: rising over `fade.in` at its start and falling over
 * `fade.out` at its end on a quarter sine,
 * so a cut from a room's sound to silence (or another track's) ramps instead of clicking.
 */
export function edgeFadeGain(t: number, duration: number, fade: { in: number; out: number }): number {
  return Math.min(fade.in > 0 ? quarterSine(t / fade.in) : 1, fade.out > 0 ? quarterSine((duration - t) / fade.out) : 1);
}

// A dip ramps in and out over this long, so a breath turned down or a click taken out doesn't click itself.
const DIP_RAMP = 0.005;

/** The gain `dips` leave at line second `t`: each holds its gain inside it and ramps back to 1 just outside. */
const dipGain = (dips: LibraryVoiceSound['dips'], t: number) =>
  dips.reduce((gain, { start, end, gain: low }) => Math.min(gain, low + (1 - low) * Math.min(1, Math.max(0, start - t, t - end) / DIP_RAMP)), 1);

/** One piece of a recorded line as a clip: from `start` media seconds, at line second `at`, for `duration`, at `gain`. */
export type RecordedPieceClip = { start: number; at: number; duration: number; gain: (seconds: number) => number };

/**
 * A recorded line's pieces as clips. Each overlap straddles its cut, with equal-power quarter-sine gains.
 * A shallow outgoing dip also tapers the vowel over the tail of that clip.
 */
export function recordedPieceClips(sound: LibraryVoiceSound, duration: number): RecordedPieceClip[] {
  return sound.pieces.map((piece, k) => {
    const incoming = sound.joins[k - 1], outgoing = sound.joins[k];
    const before = (incoming?.crossfade ?? 0) / 2, after = (outgoing?.crossfade ?? 0) / 2;
    const length = piece.duration + before + after, at = piece.at - before;
    const cross = (s: number) => {
      const rise = before ? quarterSine(s / incoming.crossfade) : 1;
      const fall = after ? quarterSine((length - s) / outgoing.crossfade) : 1;
      const taper = outgoing?.fadeOut ? quarterSine((length - s) / Math.min(length, outgoing.fadeOut)) : 1;
      return rise * fall * taper;
    };
    return { start: piece.start - before, at, duration: length, gain: (s) => cross(s) * edgeFadeGain(at + s, duration, sound.fade) * dipGain(sound.dips, at + s) };
  });
}

/** The gain that brings a source measured at `lufs` to `targetLufs`; throws if that would need a boost. */
export function levelGain(lufs: number, targetLufs: number, what: string): number {
  const gain = dbToGain(targetLufs - lufs);
  if (gain > 1.0001) throw new Error(`${what} measures ${lufs} LUFS, quieter than the ${targetLufs} LUFS it has to reach`);
  return Math.min(1, gain);
}

export type MusicTrack = {
  src: string;
  /** Seconds. */
  duration: number;
  /** Integrated loudness, measured as it plays in the mix. */
  lufs: number;
  bpm: number;
  /** Beat times in the track, in seconds. */
  beats: readonly number[];
  /** Set when `studio music fit` rebuilt the track to a video's length. */
  fit?: MusicFit;
  /** Set when `studio music gen` made the track. Lyria is in preview, so the model id traces a change in its output. */
  generated?: { model: string; prompt: string };
};

/** How a fitted track was cut from its source, so the seams can be found by ear and a refit compared against it. */
export type MusicFit = {
  /** The track it was cut from: music.<source>. */
  source: string;
  /** Stretches of the source, in its seconds, played end to end with a short crossfade at each join. */
  spans: readonly { from: number; to: number }[];
  /** Where each join falls in this track, in seconds: just before a downbeat. */
  seams: readonly number[];
  /** Beat 1 of each bar in this track, as the fit guessed it from bass hits and chord changes. */
  downbeats: readonly number[];
};

export type MusicBed = {
  track: MusicTrack;
  /** Music level between lines, in LU relative to the voice. Default −8. */
  bedRelativeLu?: number;
  /** Music level under a line, in LU relative to the voice. Default −14: a 6 LU dip from the bed, which keeps the music present under the words. */
  duckedRelativeLu?: number;
} & (
  | { /** Where in the track the video starts, in seconds. */ sourceStartSeconds?: number; pickup?: never }
  | { /** The scene scores its own pickup. Resume the fitted track when the pickup ends. */ pickup: MusicPickup; sourceStartSeconds?: never }
);

/** The bed's entrance on the video clock and the corresponding start in its source recording. */
export function musicBedStart(bed: MusicBed) {
  return { at: bed.pickup?.seconds ?? 0, from: bed.pickup?.sourceSeconds ?? bed.sourceStartSeconds ?? 0 };
}

/** Place the bed once for preview, the sample mix and sound analysis. A fitted ending rounded up to a frame
 * leaves the tail of that frame quiet instead of starting the recording again. */
export function musicBedPlayback(bed: MusicBed, videoSeconds: number, fps: number) {
  const { at, from } = musicBedStart(bed);
  const sourceLength = bed.track.duration - from;
  if (!(sourceLength > 0)) throw new Error('The music bed starts outside its recording');
  const fitted = !!bed.track.fit && !bed.sourceStartSeconds && Math.abs(at + sourceLength - videoSeconds) <= 0.5 / fps + 1e-6;
  const duration = Math.max(0, Math.min(videoSeconds - at, fitted ? sourceLength : Infinity));
  return { at, from, duration, loop: !fitted,
    sourceAt: (time: number) => time < at || time >= at + duration ? null : from + ((time - at) % sourceLength),
  };
}

// The music dips just before a line so the first word lands clear, and comes back after a breath.
const DUCK_ATTACK = 0.25;
const DUCK_RELEASE = 0.5;
const MUSIC_FADE_IN = 1;
const MUSIC_FADE_OUT = 2.5;

/** Spans the music is ducked for, with gaps too short to come back up in merged away. */
export function duckSpans(cues: readonly { start: number; end: number }[]): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  for (const { start, end } of cues.toSorted((a, b) => a.start - b.start)) {
    const last = spans.at(-1);
    if (last && start - last.end < DUCK_ATTACK + DUCK_RELEASE) last.end = Math.max(last.end, end);
    else spans.push({ start, end });
  }
  return spans;
}

/** The music's gain in dB between lines and under them; throws if the track is too quiet to reach the bed level. */
export function musicLevels(bed: MusicBed): { bedDb: number; duckedDb: number } {
  const bedDb = VOICE_LUFS + (bed.bedRelativeLu ?? -8) - bed.track.lufs;
  if (bedDb > 0.0001) throw new Error(`the music measures ${bed.track.lufs} LUFS, too quiet for a bed at ${VOICE_LUFS + (bed.bedRelativeLu ?? -8)} LUFS`);
  return { bedDb, duckedDb: VOICE_LUFS + (bed.duckedRelativeLu ?? -14) - bed.track.lufs };
}

/**
 * The music's gain at video time `t`: the bed level, dipping to the ducked level around each span (eased in dB,
 * since that's how loudness is heard), faded in at the start and out at the end where `fades` asks.
 */
export function musicGainAt(t: number, spans: readonly { start: number; end: number }[], levels: { bedDb: number; duckedDb: number }, videoDuration: number, fades: { in: boolean; out: boolean }): number {
  let duck = 0;
  for (const s of spans) {
    const into = (t - (s.start - DUCK_ATTACK)) / DUCK_ATTACK, outOf = (s.end + DUCK_RELEASE - t) / DUCK_RELEASE;
    duck = Math.max(duck, Math.min(1, into, outOf));
  }
  const fade = Math.max(0, Math.min(1, fades.in ? t / MUSIC_FADE_IN : 1, fades.out ? (videoDuration - t) / MUSIC_FADE_OUT : 1));
  return dbToGain(levels.bedDb + (levels.duckedDb - levels.bedDb) * smooth(duck)) * fade;
}

/**
 * The bed's gain at video time `t`, as the video plays it: ducked around the voice lines, faded in and out where the
 * track asks for it.
 */
export function musicBedGainAt(bed: MusicBed, cues: readonly { start: number; end: number }[], videoSeconds: number, fps: number = DEFAULT_VIDEO_FORMAT.fps): (t: number) => number {
  const spans = duckSpans(cues);
  // A track played from its own start opens as it was written to, so only one started partway through fades in. A
  // track fitted to this video's length ends on its own ending, so it isn't faded out; after a retime it no longer
  // fits, and fades like any other until `studio music fit` runs again.
  const start = musicBedPlayback(bed, videoSeconds, fps);
  const fades = { in: !!bed.sourceStartSeconds, out: start.loop };
  const levels = musicLevels(bed);
  return (t) => t < start.at ? 0 : musicGainAt(t, spans, levels, videoSeconds, fades);
}

const smooth = (k: number) => {
  const x = Math.max(0, Math.min(1, k));
  return x * x * (3 - 2 * x);
};
