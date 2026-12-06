import type { ResolvedSceneClock } from '#lib/timing/timeline/models/timeline.ts';

/** The scene clock a score is timed on: the clock a scene's binding is given. */
export type CueClock<Cue extends string = string, AnyCue extends string = string> = ResolvedSceneClock<string, Cue, string, AnyCue>;

/** The cue names a scene's clock reaches, its own and other scenes' as `<scene>.<cue>`, for typing a score. */
export type CueNamesOfClock<C> = C extends ResolvedSceneClock<string, infer Cue, string, infer AnyCue> ? Cue | AnyCue : never;
