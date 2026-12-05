// project-video-player.tsx: a project's video played live in the page by Remotion's Player, from its video.tsx rather
// than a render, so it re-times as storyboard.ts and the scenes change. A caller drives it through `playerRef`
// (seekTo, play, pause) or `frame`, and hears what loaded through `onLoadState`.
//
// Negative space: a video's `clock` isn't pinned, as a render pins it: that stops Date for the whole tab, the page
// included.
import { Player, Thumbnail, type PlayerRef } from '@remotion/player';
import * as stylex from '@stylexjs/stylex';
import { Box, Text } from '@mantine/core';
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import type { CompositionTuningProps } from '#lib/picture/video/models/composition-props.ts';
import { compositionVideoFormat, proofFrame, resolveCompositionVideo } from '#lib/picture/composition/studio/video-tuning.ts';
import { colors, spacing } from '#web/shared/ui/theme.stylex.ts';
import type { ProjectVideoModules } from '../controllers/project-video-modules.ts';
import { useProjectVideo } from '../controllers/use-project-video.ts';

/** What the player has, as its caller hears it: a ready video's format and length, or why there's none. */
export type ProjectVideoLoadState =
  | { state: 'loading' }
  | { state: 'none' }
  | { state: 'failed'; error: string }
  /** `error`: a newer copy failed to load, and the last that did plays on. */
  | { state: 'ready'; fps: number; durationInFrames: number; width: number; height: number; error: string | null };

export type ProjectVideoPlayerProps = CompositionTuningProps & {
  readonly project: string;
  /** Remotion's handle on the player: seekTo, play, pause, getCurrentFrame, and its events. */
  readonly playerRef?: RefObject<PlayerRef | null>;
  /** The frame to show: the player seeks whenever it changes. Leave it out to drive the player through `playerRef`. */
  readonly frame?: number;
  /** Remotion's own controls bar; off by default, for a caller with its own transport. */
  readonly controls?: boolean;
  /** Forward shuttle speed. */
  readonly playbackRate?: number;
  /** A host following the media clock can play through the end or repeat two inclusive frame marks. */
  readonly playbackRange?: 'full' | { from: number; end: number };
  /** Burn the video's captions in, as a captioned render does. */
  readonly captions?: boolean;
  readonly onLoadState?: (load: ProjectVideoLoadState) => void;
  /** Shown in place of the player while it has no video; a message naming why by default. */
  readonly fallback?: (load: Exclude<ProjectVideoLoadState, { state: 'ready' }>) => ReactNode;
};

const styles = stylex.create({
  frame: { width: '100%', background: colors.screen },
  placeholder: { display: 'flex', alignItems: 'center', justifyContent: 'center', aspectRatio: '16 / 9', padding: spacing.inset, overflow: 'auto' },
  message: { color: colors.dim, whiteSpace: 'pre-wrap' },
  failed: { color: colors.danger },
});

// Inline, as the Player reads its size from `style`: given a width alone, it takes its height from the video's aspect.
// A class can't say this, since without a style width it sets its inline size to the composition's pixels.
const PLAYER_STYLE = { width: '100%' } as const;

// Lazy, so a page that never plays a video never loads lib's picture code. Module-level: the Player wants it stable.
const loadProjectVideoComposition = () => import('./project-video-composition.tsx').then(({ ProjectVideoComposition }) => ({ default: ProjectVideoComposition }));

const WAITING_TEXT = { loading: 'Loading the video…', none: 'This project has no video.tsx.' } as const;

function ProjectVideoMessage({ load }: { load: Exclude<ProjectVideoLoadState, { state: 'ready' }> }) {
  const text = load.state === 'failed' ? load.error : WAITING_TEXT[load.state];
  return <Text ff="monospace" size="xs" {...stylex.props(styles.message, load.state === 'failed' && styles.failed)}>{text}</Text>;
}

type PlayableFormat = { fps: number; durationInFrames: number; width: number; height: number };

const clampFrame = (frame: number, frames: number) => Math.max(0, Math.min(Math.round(frame), frames - 1));

type ProjectVideoStageProps = Pick<ProjectVideoPlayerProps, 'frame' | 'controls' | 'playbackRate' | 'playbackRange' | 'captions' | 'tuningSubject' | 'tuningValues'> & {
  readonly modules: ProjectVideoModules;
  readonly format: PlayableFormat;
  readonly proofAt?: number;
  readonly playerRef: RefObject<PlayerRef | null>;
};

function ProjectVideoStage({ modules, format, proofAt, playerRef, frame, controls, playbackRange, playbackRate, tuningSubject, tuningValues, captions = false }: ProjectVideoStageProps) {
  const inputProps = useMemo(() => ({ modules, captions, tuningSubject, tuningValues }), [modules, captions, tuningSubject, tuningValues]);
  useLayoutEffect(() => {
    const player = playerRef.current;
    if (!player || frame === undefined) return;
    // Remotion automatically resumes a seek issued while playing. A controlled frame must stay put.
    player.pause();
    const current = player.getCurrentFrame(), target = clampFrame(frame, format.durationInFrames);
    if (target !== current) player.seekTo(target);
  }, [frame, format.durationInFrames, playerRef]);
  if (proofAt !== undefined) {
    return <Thumbnail lazyComponent={loadProjectVideoComposition} inputProps={inputProps} frameToDisplay={proofAt}
      compositionWidth={format.width} compositionHeight={format.height} fps={format.fps} durationInFrames={format.durationInFrames} style={PLAYER_STYLE} />;
  }
  return (
    <Box {...stylex.props(styles.frame)}>
      <Player
        ref={playerRef}
        lazyComponent={loadProjectVideoComposition}
        inputProps={inputProps}
        durationInFrames={format.durationInFrames}
        fps={format.fps}
        compositionWidth={format.width}
        compositionHeight={format.height}
        initialFrame={frame === undefined ? undefined : clampFrame(frame, format.durationInFrames)}
        controls={controls}
        playbackRate={playbackRate}
        loop={typeof playbackRange === 'object'}
        inFrame={typeof playbackRange === 'object' ? playbackRange.from : undefined}
        outFrame={typeof playbackRange === 'object' ? playbackRange.end : undefined}
        moveToBeginningWhenEnded={playbackRange ? false : undefined}
        acknowledgeRemotionLicense
        style={PLAYER_STYLE}
      />
    </Box>
  );
}

export function ProjectVideoPlayer({ project, tuningSubject, tuningValues, playerRef, frame, playbackRange, playbackRate, controls = false, captions = false, onLoadState, fallback }: ProjectVideoPlayerProps) {
  const load = useProjectVideo(project);
  const ownRef = useRef<PlayerRef>(null);
  const source = load.state === 'ready' ? load.modules : null;
  const video = useMemo(() => {
    if (!source) return null;
    const subject = tuningSubject ?? { kind: 'video', composition: project };
    return resolveCompositionVideo({ default: source.video, tuning: source.tuning }, subject, tuningValues);
  }, [source, project, tuningSubject, tuningValues]);
  const { state } = load;
  const format = useMemo(() => video ? compositionVideoFormat(video, tuningSubject) : null, [video, tuningSubject]);
  const proofAt = video && tuningSubject?.kind === 'frame' ? proofFrame(video, tuningSubject) : undefined;
  const error = load.state === 'ready' || load.state === 'failed' ? load.error : null;
  const { fps, durationInFrames, width, height } = format ?? {};
  const loadState = useMemo((): ProjectVideoLoadState => {
    if (fps !== undefined && durationInFrames !== undefined && width !== undefined && height !== undefined) return { state: 'ready', fps, durationInFrames, width, height, error };
    return state === 'failed' ? { state, error: error ?? '' } : { state: state === 'none' ? 'none' : 'loading' };
  }, [state, fps, durationInFrames, width, height, error]);
  const reportLoadState = useEffectEvent((next: ProjectVideoLoadState) => onLoadState?.(next));
  useEffect(() => reportLoadState(loadState), [loadState]);

  if (load.state !== 'ready') {
    return <Box {...stylex.props(styles.frame, styles.placeholder)}>{fallback ? fallback(load) : <ProjectVideoMessage load={load} />}</Box>;
  }
  return <ProjectVideoStage modules={load.modules} format={format!} proofAt={proofAt} tuningValues={tuningValues} tuningSubject={tuningSubject} playerRef={playerRef ?? ownRef} frame={frame} controls={controls} playbackRate={playbackRate} playbackRange={playbackRange} captions={captions} />;
}
