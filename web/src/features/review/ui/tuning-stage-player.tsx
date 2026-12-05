import { Box, Text } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { createPortal } from 'react-dom';
import { colors } from '#web/shared/ui/theme.stylex.ts';
import { useTuningStagePlayback, type DrawnStage } from './use-tuning-stage-playback.ts';
import { Player, type PlayerRef } from '@remotion/player';
import { useImperativeHandle, useMemo, useRef, type Ref } from 'react';
import type { VideoDef } from '#lib/picture/video/studio/video.ts';
import type { TuningSubject } from '#lib/platform/tuning/models/tuning.ts';
import { compositionVideoFormat } from '#lib/picture/composition/studio/video-tuning.ts';
import type { ProjectVideoModules } from '#web/features/video-preview/index.ts';
import type { TuningStage, TuningStageTake } from './tuning-viewer-props.ts';
import { performanceAudition } from './tuning-compare-clock.ts';
import { clampTuningFrame } from './tuning-loop.ts';

type Take = TuningStageTake<VideoDef>;
export type StagePictures = { modules: ProjectVideoModules; subject: TuningSubject; take: Take; peer?: Take; screen: HTMLDivElement | null; onDrawn: (stamp: DrawnStage) => void };
export type TuningStageHandle = {
  playback: () => { frame: number; playing: boolean } | undefined;
  displayed: (side: 'A' | 'B') => number | undefined;
};
const styles = stylex.create({ preparing: { position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', backgroundColor: colors.screen, color: colors.cream } });
const loadPictures = () => import('./tuning-stage-pictures.tsx').then(module => ({ default: module.TuningStagePictures }));
const fit = { width: '100%' } as const;

function useStageTake({ resolved, audible, offset, side }: Take) {
  return useMemo(() => ({resolved, audible, offset, side}), [resolved, audible, offset, side]);
}

/** One media clock, also when the two variants have different cue offsets, lengths or frame rates. */
export function TuningStagePlayer({ stage, modules, subject, screen, clock }: {
  stage: TuningStage<VideoDef>; modules: ProjectVideoModules; subject: TuningSubject; screen: HTMLDivElement | null; clock: Ref<TuningStageHandle>;
}) {
  const player = useRef<PlayerRef>(null);
  const { frame, playback, rate } = stage;
  const take = useStageTake(stage.take), other = useStageTake(stage.peer ?? stage.take);
  const peer = stage.peer && other;
  const fps = peer?.audible ? peer.resolved.fps : take.resolved.fps;
  const ratio = fps / stage.fps;
  const frames = Math.ceil(stage.frames * ratio);
  const toNative = (f: number) => clampTuningFrame(f * ratio, frames);
  const { width, height } = compositionVideoFormat(take.resolved.piece);
  const sources = useMemo(() => ({ modules, subject, take, peer, screen }), [modules, subject, take, peer, screen]);
  const from = playback?.range && toNative(playback.range.from), end = playback?.range && toNative(playback.range.end);
  const origin = toNative(playback?.from ?? frame);
  const advancing = rate > 0 && (from === undefined || from !== end);
  const local = (origin / fps + take.offset) * take.resolved.fps;
  const performance = take.resolved.performances?.find(lane => lane.beats[0].frame <= local && local < lane.beats[lane.beats.length - 1].frame);
  const last = performance && performanceAudition(take.resolved, performance).end;
  const passageEnd = last === undefined ? origin : Math.min(frames - 1, Math.round((last / take.resolved.fps - take.offset) * fps));
  const { onDrawn, progress } = useTuningStagePlayback(player, {
    started: playback?.started, origin, advancing, from: from ?? origin, end: end ?? passageEnd,
  }, sources, screen, stage.muted);
  const input = useMemo((): StagePictures => ({ ...sources, onDrawn }), [sources, onDrawn]);
  useImperativeHandle(clock, () => ({
    playback: () => player.current && { frame: Math.round((progress === null ? player.current.getCurrentFrame() : origin) / ratio), playing: progress !== null || player.current.isPlaying() } || undefined,
    displayed(side) {
      const slot = take.side === side ? take : peer;
      if (!slot || !player.current) return undefined;
      return clampTuningFrame((player.current.getCurrentFrame() / fps + slot.offset) * slot.resolved.fps, slot.resolved.frames);
    },
  }));
  const preparing = progress !== null && <Box {...stylex.props(styles.preparing)}><Text size="sm">Preparing playback · {progress}%</Text></Box>;
  return <><Player ref={player} lazyComponent={loadPictures} inputProps={input} initialFrame={origin}
    fps={fps} durationInFrames={frames} compositionWidth={width} compositionHeight={height} style={fit}
    inFrame={advancing ? from : undefined} outFrame={advancing ? end : undefined} loop={!!playback?.loop}
    moveToBeginningWhenEnded={false} playbackRate={Math.max(1, rate)} acknowledgeRemotionLicense />{preparing}{screen && preparing && createPortal(preparing, screen)}</>;
}
