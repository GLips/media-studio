import { Box, Button, Text } from '@mantine/core';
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
import { stageWarmth } from './tuning-stage-warmth.ts';
import type { PreparedPictures } from './tuning-prepared-clip.tsx';
import { passageLastFrame } from './tuning-compare-clock.ts';
import { clampTuningFrame } from './tuning-loop.ts';

type Take = TuningStageTake<VideoDef>;
export type StagePictures = { modules: ProjectVideoModules; subject: TuningSubject; take: Take; peer?: Take; screen: HTMLDivElement | null; warmth: ReturnType<typeof stageWarmth>; onDrawn: (stamp: DrawnStage) => void; prepared?: PreparedPictures };
export type TuningStageHandle = {
  playback: () => { frame: number; playing: boolean } | undefined;
  displayed: (side: 'A' | 'B') => number | undefined;
};
const styles = stylex.create({ preparing: { position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', backgroundColor: colors.screen, color: colors.cream } });
const loadPictures = () => import('./tuning-stage-pictures.tsx').then(module => ({ default: module.TuningStagePictures }));
const fit = { width: '100%' } as const;
const loadingPicture = () => <Box role="status" {...stylex.props(styles.preparing)}><Text size="sm">Drawing preview…</Text></Box>;

function useStageTake({ resolved, values, audible, offset, side }: Take) {
  return useMemo(() => ({resolved, values, audible, offset, side}), [resolved, values, audible, offset, side]);
}

/** One media clock, also when the two variants have different cue offsets, lengths or frame rates. */
export function TuningStagePlayer({ stage, modules, subject, screen, clock }: {
  stage: TuningStage<VideoDef>; modules: ProjectVideoModules; subject: TuningSubject; screen: HTMLDivElement | null; clock: Ref<TuningStageHandle>;
}) {
  const player = useRef<PlayerRef>(null);
  const { frame, playback, rate } = stage;
  const take = useStageTake(stage.take), other = useStageTake(stage.peer ?? stage.take);
  const peer = stage.peer && other;
  const anchor = peer?.audible ? peer : take, fps = anchor.resolved.fps;
  const ratio = fps / stage.fps;
  const frames = Math.ceil(stage.frames * ratio);
  const toNative = (f: number) => clampTuningFrame(f * ratio, frames);
  const { width, height } = compositionVideoFormat(take.resolved.piece);
  const warmth = useMemo(() => stageWarmth(JSON.stringify([modules.epoch, subject])), [modules.epoch, subject]);
  const sources = useMemo(() => ({ modules, subject, take, peer, screen, warmth }), [modules, subject, take, peer, screen, warmth]);
  const from = playback?.range && toNative(playback.range.from), end = playback?.range && toNative(playback.range.end);
  const origin = toNative(playback?.from ?? frame);
  const advancing = rate > 0 && (from === undefined || from !== end);
  const local = (origin / fps + anchor.offset) * anchor.resolved.fps;
  const last = passageLastFrame(anchor.resolved, local, stage.selection);
  const passageEnd = Math.min(frames - 1, last === undefined ? origin + Math.ceil(fps * 4) - 1 :
    Math.round((last / anchor.resolved.fps - anchor.offset) * fps));
  const { onDrawn, busy, progress, failure, retry, prepared } = useTuningStagePlayback(player, {
    started: playback?.started, origin, advancing, from: from ?? origin, end: end ?? passageEnd, fps, frames, loop: !!playback?.loop,
  }, sources, stage.muted);
  const input = useMemo((): StagePictures => ({ ...sources, onDrawn, prepared }), [sources, onDrawn, prepared]);
  useImperativeHandle(clock, () => ({
    playback: () => player.current && { frame: Math.round((!busy ? player.current.getCurrentFrame() : origin) / ratio), playing: busy || failure !== null || player.current.isPlaying() } || undefined,
    displayed(side) {
      const slot = take.side === side ? take : peer;
      if (!slot || !player.current) return undefined;
      return clampTuningFrame((player.current.getCurrentFrame() / fps + slot.offset) * slot.resolved.fps, slot.resolved.frames);
    },
  }));
  const preparing = (busy || failure) && <Box {...stylex.props(styles.preparing)}>
    {failure ? <Box><Text size="sm">{failure}</Text><Button onClick={retry}>Retry preview</Button></Box> : <Text size="sm">Preparing playback{progress === null ? '…' : ' ' + Math.round(progress * 100) + '%'}</Text>}
  </Box>;
  return <><Player ref={player} lazyComponent={loadPictures} inputProps={input} initialFrame={origin}
    fps={fps} durationInFrames={frames} compositionWidth={width} compositionHeight={height} style={fit}
    inFrame={advancing ? from : undefined} outFrame={advancing ? end : undefined} loop={!!playback?.loop}
    renderPoster={loadingPicture} showPosterWhenBuffering showPosterWhenBufferingAndPaused
    moveToBeginningWhenEnded={false} playbackRate={Math.max(1, rate)} acknowledgeRemotionLicense />{preparing}{screen && preparing && createPortal(preparing, screen)}</>;
}
