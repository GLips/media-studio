// composition-props.ts: what Node hands the compositions Root.tsx registers (lib/picture/composition/studio/Root.tsx),
// and how it renders them: the contract between the renderer (lib/output/render/engine/) and the composition.

import type { TuningSubject, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { PictureDraft } from '#lib/picture/frame/models/picture-draft.ts';
import type { LensMode } from '#lib/picture/lens/models/lens-mode.ts';
import type { TraceDetail } from '#lib/platform/trace/models/trace-detail.ts';

/** Serializable input shared by the Player, selectComposition and renderFrames/renderStill. */
export type CompositionTuningProps = {
  /** Complete canonical knob values for the candidate. Omit to render the ordinary source export. */
  tuningValues?: TuningValues;
  /** Defaults to the selected project's video (or the selected solo blockout). */
  tuningSubject?: TuningSubject;
};

export type VideoProps = CompositionTuningProps & {
  /** Burn captions in. */
  captions: boolean;
  /** Measure every frame for the framing check and motion tracks (see probe.tsx). */
  probe: boolean;
  /** Previs scenes show their blockouts, even where generated footage exists (see previs.tsx). */
  blockouts: boolean;
  /** Play the project's cue list (sfx/cues.json) whether or not the video does (`sfxCueList`), to audition it. */
  auditionSfxCueList?: boolean;
  /** The bed plays this track of the project's music/index.ts in place of video.tsx's, to hear it (`studio mix --bed`). */
  bedTrack?: string;
  /** The frames a render traces in detail (`studio render --trace`); none when left out. */
  traceDetail?: TraceDetail;
  /** How the lens draws: fast, or the reference the fast path is measured against (lens-mode.ts). */
  lens?: LensMode;
  /**
   * Painting property values over every scene's, by the source's factory name, as `studio look --set` checked them:
   * a dial swept in context (composition-painting-values-install.ts).
   */
  paintingValues?: PaintingValuesProp;
  /** Draw the picture (the default); off for a pass that only measures frames or gathers sound (video-format.ts). */
  picture?: boolean;
  /** Draw the picture as a draft (picture-draft.ts), as `studio playblast` does; the real picture when left out. */
  draft?: PictureDraft;
  /** Report each frame's sound clips, for a render's sound walk (sound-clip.tsx's SoundClipProbe). */
  soundClips?: boolean;
  /** Where the render serves the placements it made once in Node, for each page to adopt (render-placements.ts). */
  stampPlacements?: string;
  /** Where the render serves its solved-paint cache, for each page's sheet solves (render-paint-cache.ts). */
  paintCache?: string;
  /** Where the render prepares the drawings its pages paint, in Node, for each page to adopt (render-drawings.ts). */
  drawings?: string;
  /** The last frame this page's render draws: how far ahead its painted shots ask for drawings. */
  drawUntil?: number;
  /** Where the page sends each frame it composites (render-frame-sink.ts); none for a pass that sends no picture. */
  frameSink?: string;
  /**
   * The origin serving the library's media and a render's frames of it (library-media-server.ts), set by a render and
   * `studio preview`; the studio app serves them on its own origin and leaves it out.
   */
  libraryMedia?: string;
};

/** Property values by painting source, then by property: JSON across the page's boundary. */
export type PaintingValuesProp = Readonly<Record<string, Readonly<Record<string, string | number | boolean>>>>;

/** One previs scene's blockout alone (BlockoutSolo), for `studio gen video`, run for the chosen model's `seconds`. */
export type BlockoutSoloProps = CompositionTuningProps & { scene: string; seconds: number };

export type ReplayProps = VideoProps & { order: number[] };

/**
 * How Node renders a composition rather than what it draws, carried in its defaultProps because selectComposition
 * hands those back; the components ignore it. lib/output/render/engine/render-session.ts's workersFor reads it.
 */
export type CompositionRenderSettings = { renderWorkers?: number };
