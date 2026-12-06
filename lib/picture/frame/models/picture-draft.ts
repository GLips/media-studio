// picture-draft.ts: a picture drawn as a draft, for a playblast: quick enough to watch acting at speed, never delivered.

/**
 * How a draft draws: each frame at `scale` of the video's size (the render's frames are that size too), one exposure a
 * frame (no lens averaging, soft shadows or motion blur), on whatever WebGPU adapter the browser has, CPU ones
 * included. Its parts may be kept across frames, so a frame can depend on the ones drawn before it in its tab.
 */
export type PictureDraft = {
  readonly scale: number;
  /** Use the live reviewer’s rehearsal look, including when preparing a slow passage offscreen. */
  readonly rehearsal?: boolean;
  /** Replay completed stage frames within one immutable live candidate. Replace this draft when its source or values change. */
  readonly cacheFrames?: boolean;
};
