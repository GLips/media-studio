// previs.ts: a previs scene's clip as generated/previs-clips.ts lists it, shared by the composition (Video.tsx) and
// the clip player (previs.tsx). Where a scene's blockout render starts and what `studio gen video` asks for are the
// laid video's (lib/picture/video/studio/video-timeline-report.ts). Clip time is blockout time less the span's `from`.

/** One scene's previs clip, as generated/previs-clips.ts lists it. */
export type PrevisClip = { src: string; from: number; duration: number };
