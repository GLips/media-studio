// Root.tsx: registers the one project this bundle was built for (see lib/output/render/engine/project-bundle.ts). Its video is a composition
// named after its folder, plus a replay of it for `studio repeatable` and a previs scene's blockout alone for
// `studio gen video`. Its stills are one one-frame composition each, `still-<design>-<preset>-<variant>`, in a
// folder per design.

import { Composition, Folder, Freeze, useCurrentFrame } from 'remotion';
import { previsClips } from '@previs-clips';
import music from '@music';
import sfxCues from '@sfx-cues';
import * as stillSource from '@stills';
import { resolveCompositionStill, stillSize } from './still-tuning.ts';
import { TunableStill } from './tunable-still.tsx';
import * as videoModule from '@video';
import { useMemo } from 'react';
import { CompositionPicture } from './composition-picture.tsx';
import { compositionVideoFormat, resolveCompositionVideo, type VideoTuningSource } from './video-tuning.ts';
import { DEFAULT_VIDEO_FORMAT } from '#lib/picture/frame/models/frame.ts';
import { previsSpan } from '#lib/picture/video/studio/video-timeline-report.ts';
import { STILL_PRESETS, stillName, type StillProps, type StillRenderProps } from '#lib/picture/stills/models/still-presets.ts';
import type { StillsDef } from '#lib/picture/stills/studio/stills.tsx';
import { laidVideoOf, videoFormatOf, type VideoDef } from '#lib/picture/video/studio/video.ts';
import { PictureRoot } from '#lib/picture/readback/studio/picture-root.tsx';
import { BlockoutSolo, Video } from './Video.tsx';
import type { BlockoutSoloProps, CompositionTuningProps, CompositionRenderSettings, ReplayProps, VideoProps } from '#lib/picture/video/models/composition-props.ts';

/**
 * Stops `Date` at `clock` for the whole tab. Timers, animation frames and performance.now keep real time, and
 * Remotion's timeouts are timers. The cost: Remotion's few Date.now readings (delayRender timings, media cache ages)
 * stop too. Stopped, not ticking with the frame: that would need a global frame counter. Modules reading the clock
 * as they load, before this runs, see real time.
 */
function pinBrowserDate(clock: string) {
  const RealDate = Date, pinned = new RealDate(clock).getTime();
  if (Number.isNaN(pinned)) throw new Error(`defineVideo: clock "${clock}" isn't a date`);
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [pinned], newTarget),
    // Date() called without `new` is now as a string.
    apply: () => new RealDate(pinned).toString(),
    get: (target, key) => (key === 'now' ? () => pinned : Reflect.get(target, key)),
  });
}
const ordinaryStills = stillSource.default;
const source: VideoTuningSource = videoModule;
const ordinaryVideo = source.default;
if (ordinaryVideo?.clock !== undefined) pinBrowserDate(ordinaryVideo.clock);

const videoSubject = { kind: 'video', composition: PROJECT_SLUG } as const;
function candidate({ tuningValues, tuningSubject = videoSubject }: CompositionTuningProps) {
  if (tuningSubject.kind === 'still' || tuningSubject.composition !== PROJECT_SLUG) throw new Error('Tuning subject belongs to a different composition');
  return resolveCompositionVideo(source, tuningSubject, tuningValues);
}

function useCandidate({ tuningValues, tuningSubject }: CompositionTuningProps) {
  return useMemo(() => candidate({ tuningValues, tuningSubject }), [tuningValues, tuningSubject]);
}

function ProjectVideo({ bedTrack, ...props }: VideoProps & CompositionRenderSettings) {
  const piece = useCandidate(props);
  const played = useMemo(() => {
    if (bedTrack === undefined) return piece;
    const track = music?.[bedTrack];
    if (!track) throw new Error(`No music track named ${bedTrack}`);
    return { ...piece, bed: { ...piece.bed, track } };
  }, [piece, bedTrack]);
  return <CompositionPicture video={played} previsClips={previsClips} sfxCues={sfxCues} {...props} />;
}

/**
 * Frame i shows the video's frame order[i] (the last one past the end). Rendered in one tab, that gives each frame a
 * chosen history, which renderFrames can't (it sorts the frames it's asked for).
 */
const ReplayVideo = ({ order, ...props }: ReplayProps & CompositionRenderSettings) => (
  <PictureRoot>
    <Freeze frame={order[Math.min(useCurrentFrame(), order.length - 1)]}>
      <Video video={useCandidate(props)} previsClips={previsClips} sfxCues={sfxCues} {...props} />
    </Freeze>
  </PictureRoot>
);

function ProjectBlockout(props: BlockoutSoloProps & CompositionRenderSettings) {
  const subject = useMemo(() => ({ kind: 'blockout', composition: PROJECT_SLUG, scene: props.scene }) as const, [props.scene]);
  const piece = useCandidate({ ...props, tuningSubject: props.tuningSubject ?? subject });
  return <PictureRoot><BlockoutSolo video={piece} {...props} /></PictureRoot>;
}

export function Root() {
  return (
    <>
      {ordinaryVideo && <VideoCompositions video={ordinaryVideo} />}
      {ordinaryStills && <StillCompositions stills={ordinaryStills} />}
    </>
  );
}

const ProjectStill = (props: StillRenderProps & Pick<CompositionTuningProps, 'tuningValues'>) => <TunableStill source={stillSource} {...props} />;

function StillCompositions({ stills }: { stills: StillsDef }) {
  return Object.entries(stills.designs).map(([design, { presets, variants }]) => (
    <Folder key={design} name={`stills-${design}`}>
      {presets.flatMap((preset) => Object.entries(variants).map(([variant, { axes }]) => {
        const props: StillProps = { design, preset, variant, axes };
        return <Composition key={stillName(props)} id={`still-${stillName(props)}`} component={ProjectStill} {...STILL_PRESETS[preset]} fps={DEFAULT_VIDEO_FORMAT.fps} durationInFrames={1} defaultProps={props}
          calculateMetadata={({ props: input }) => {
            const subject = { kind: 'still', design, preset, variant } as const;
            const candidateStills = resolveCompositionStill(stillSource, subject, input.tuningValues);
            const { width, height } = stillSize(candidateStills, subject);
            return { width, height, props: { ...input, design, preset, variant } };
          }} />;
      }))}
    </Folder>
  ));
}

function VideoCompositions({ video }: { video: VideoDef }) {
  const tl = laidVideoOf(video);
  const { fps, width, height } = videoFormatOf(video);
  const { frames } = tl;
  const settings: CompositionRenderSettings = video.renderWorkers === undefined ? {} : { renderWorkers: video.renderWorkers };
  const firstPrevis = tl.scenes.find((scene) => scene.previs)?.id;
  return (
    <>
      <Composition
        id={PROJECT_SLUG}
        component={ProjectVideo}
        width={width}
        height={height}
        fps={fps}
        durationInFrames={frames}
        calculateMetadata={({ props }) => compositionVideoFormat(candidate(props), props.tuningSubject)}
        defaultProps={{ captions: false, probe: false, blockouts: false, ...settings } satisfies VideoProps & CompositionRenderSettings}
      />
      <Composition
        id={REPLAY_SLUG}
        component={ReplayVideo}
        width={width}
        height={height}
        fps={fps}
        durationInFrames={frames}
        // Never shorter than the video: a frozen frame is clamped to the composition's length.
        calculateMetadata={({ props }) => ({ durationInFrames: Math.max(laidVideoOf(candidate(props)).frames, props.order.length) })}
        defaultProps={{ captions: false, probe: false, blockouts: false, order: [0], ...settings } satisfies ReplayProps & CompositionRenderSettings}
      />
      {firstPrevis && (
        <Composition
          id={BLOCKOUT_SLUG}
          component={ProjectBlockout}
          width={width}
          height={height}
          fps={fps}
          durationInFrames={fps * 4}
          calculateMetadata={({ props }) => ({ durationInFrames: props.seconds * fps })}
          defaultProps={{ scene: firstPrevis, seconds: previsSpan(tl, firstPrevis).duration, ...settings } satisfies BlockoutSoloProps & CompositionRenderSettings}
        />
      )}
    </>
  );
}
