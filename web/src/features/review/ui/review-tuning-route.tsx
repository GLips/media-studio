import { HasLiveDraft, ReviewSourceSwitch } from './review-source-switch.tsx';
import { roundArrivalFrame, TuningRoundArrival } from './tuning-round-arrival.tsx';
import type { ReviewArtifact } from '#lib/output/review/models/review-artifact.ts';
import { TuningNoteMarks } from './tuning-note-marks.tsx';
import { reviewTuningTopic } from '#lib/output/review/models/review-tuning.ts';
import { projectFileUrl } from '#web/shared/media-urls.ts';
import { useProjectPulse } from '#web/features/projects/index.ts';
import { reviewFileQueryOptions } from '../controllers/review-queries.ts';
import { tuningContextLanes } from './tuning-context-lanes.tsx';
import { Button, Menu, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import type { PlayerRef } from '@remotion/player';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { proofFrame, compositionVideoFormat } from '#lib/picture/composition/studio/video-tuning.ts';
import { stillSize } from '#lib/picture/composition/studio/still-tuning.ts';
import type { Tuning, TuningRoundKey, TuningRoundView } from '#lib/platform/tuning/models/tuning.ts';
import { REVIEW_ID_BYTES, reviewIdOfBytes } from '#lib/output/review/models/review-threads.ts';
import { useProjectStill, projectTuningRound, ProjectVideoPlayer, ProjectStillPreview, useProjectVideo } from '#web/features/video-preview/index.ts';
import { StudioShell } from '#web/shared/ui/studio-shell.tsx';
import { reviewTuning } from '../controllers/review-tuning.ts';
import { lastCheckedFrameFn } from '../controllers/tuning-frame-functions.ts';
import { tuningFrames } from '../controllers/tuning-frames.ts';
import { useReviewOps } from '../controllers/use-review-ops.ts';
import { useReviewSearch } from '../controllers/review-search.ts';
import { ReviewThreadComposer } from './review-thread-composer.tsx';
import { ReviewThreadScopeProvider } from './review-thread-scope.tsx';
import { useReviewDraft } from './use-review-draft.ts';
import type { TuningNoteDraft } from './tuning-note.ts';
import { TuningViewer, type TuningViewerFrame, type TuningViewerProps } from './tuning-viewer.tsx';

const service = { ...reviewTuning, ...tuningFrames };
function noteAnchor(artifact: ReviewArtifact | null, frame: number) {
  if (!artifact) return { on: 'project' } as const;
  const writtenOn = { path: artifact.path, hash: artifact.render.hash };
  if (artifact.kind === 'still') return { on: 'still', writtenOn } as const;
  return { on: 'video', frame, writtenOn } as const;
}

type HostProps<P> = {
  artifact: ReviewArtifact | null;
  tuning: Tuning<P>; round: TuningRoundKey; size: { width: number; height: number }; frame?: number;
  renderPicture: (pane: TuningViewerFrame<P>) => ReactNode; displayed?: (side: 'A' | 'B') => number | undefined;
  readPlayback?: TuningViewerProps<P>['readPlayback'];
  inspectionFrame?: TuningViewerProps<P>['inspectionFrame'];
  fileReview?: ReactNode; renderSwitch?: ReactNode; contextLanes?: TuningViewerProps<P>['contextLanes'];
};

function LoadedRound<P>({ artifact, initial, tuning, round, size, frame, renderPicture, displayed, readPlayback, fileReview, renderSwitch, contextLanes, inspectionFrame }: HostProps<P> & { initial: TuningRoundView }) {
  const [search, setSearch] = useReviewSearch();
  const draft = useReviewDraft(JSON.stringify(round));
  const ops = useReviewOps(round.project);
  const [drawing, draw] = useState(false);
  const [pin, setPin] = useState<TuningNoteDraft>();
  const pulse = useProjectPulse(round.project);
  const records = useQuery(reviewFileQueryOptions(round.project, pulse.revision));
  const proof = useQuery({ queryKey: ['last-checked-frame', round], queryFn: () => lastCheckedFrameFn({ data: round }),
    enabled: tuning.knobs.some(k => k.live === 'checked-only'), refetchOnWindowFocus: false });
  const file = records.data;
  const notes = file?.threads.filter(t => t.anchor.tuning && reviewTuningTopic(t.anchor.tuning.snapshot.round) === reviewTuningTopic(round));
  const focused = notes?.find(t => t.id === search.note);
  const noteContext = focused?.anchor.tuning;
  const noteToRead = focused && noteContext ? { note: { context: noteContext }, text: focused.entries[0].text,
    imageUrl: 'image' in focused.anchor && focused.anchor.image ? projectFileUrl(round.project, focused.anchor.image) : undefined,
    close: () => setSearch({ note: undefined }) } : undefined;
  const noteMenu = !!notes?.length && <Menu><Menu.Target><Button>Notes ({notes.length})</Button></Menu.Target>
    <Menu.Dropdown>{notes.map(note => <Menu.Item key={note.id} onClick={() => setSearch({ note: note.id })}>
      {note.anchor.tuning?.seen.side} · {note.entries[0].text}
    </Menu.Item>)}</Menu.Dropdown></Menu>;
  if (records.isPending || proof.isLoading) return <Text>Loading review…</Text>;
  if (fileReview && search.note && file && !focused) return <HasLiveDraft.Provider value>{fileReview}</HasLiveDraft.Provider>;
  return <StudioShell start={<Text>{round.project}</Text>} end={<>{noteMenu}{renderSwitch}</>}>
    <ReviewThreadScopeProvider value={{ project: round.project, subject: { on: 'project' }, draft, ops, media: null, threads: undefined, search, setSearch }}>
      <TuningViewer tuning={tuning} initial={initial} review={service} sourceSize={size}
        lastChecked={proof.data ?? undefined} contextLanes={contextLanes} inspectionFrame={inspectionFrame} noteToRead={noteToRead}
        formatStrip={<Text size="xs" px="inset">{size.width} × {size.height} · {round.subject.kind === 'still' ? round.subject.preset : 'Proof frame'}</Text>}
        initialFrame={frame ?? search.f ?? (file && roundArrivalFrame(file, round))} renderPicture={renderPicture} displayedFrame={displayed} readPlayback={readPlayback}
        suspended={drawing && draft.isOpen}
        renderMarks={(pane, selectControl) => {
          if (pin && draft.isOpen && pane.side === pin.note.context.seen.side && pane.frame === pin.note.context.seen.frame) return <TuningNoteMarks draft={draft} point={pin.note.point} drawing={drawing} done={() => draw(false)} />;
          return file && pane.side === 'B' && pane.editable && !pane.playing && !draft.isOpen
            ? <TuningRoundArrival fps={pane.resolved.fps} file={file} round={round} knobs={tuning.knobs} selectControl={selectControl} openPin={id => setSearch({ note: id })} /> : null;
        }}
        noteComposer={pin && draft.isOpen ? <><Button onClick={() => draw(!drawing)}>{drawing ? 'Finish drawing' : 'Draw on this frame'}</Button>
          <ReviewThreadComposer docked="foot" tuning={pin} /></> : undefined}
        onNote={(note, capture, accept) => {
          const id = reviewIdOfBytes(crypto.getRandomValues(new Uint8Array(REVIEW_ID_BYTES)));
          draw(false);
          const anchor = noteAnchor(artifact, note.context.seen.frame);
          draft.setAnchor(anchor);
          setPin({ note, capture, post: async ({ context, point, marks, kind, text, image }) => {
            const result = await reviewTuning.addNote({ op: 'thread.add', id, operationId: id, expectedRevision: context.snapshot.revision,
              context, anchor: { ...anchor, ...(point && { point }), marks: [...marks] }, kind, text, ...(image && { image }) });
            if (result.result === 'conflict') throw new Error('Current changed. Reload to review the new landing.');
            accept(result.view);
            setPin(undefined);
          } });
        }} />
    </ReviewThreadScopeProvider>
  </StudioShell>;
}

function BoundRound<P>(props: HostProps<P>) {
  const query = useQuery({ queryKey: ['tuning-round', props.round], queryFn: () => service.read(props.round), retry: false });
  if (query.error) throw query.error;
  return query.data ? <LoadedRound key={JSON.stringify(props.round)} {...props} initial={query.data} /> : <Text>Loading review…</Text>;
}

type RouteProps = { project: string; path: string; children: ReactNode; artifact: ReviewArtifact | null };

/** An exact authored binding opens on its ordinary artifact URL, including before the first render. */
export function ReviewTuningRoute({ project, path, children, artifact }: RouteProps) {
  const video = useProjectVideo(project);
  const still = useProjectStill(project);
  const [search] = useReviewSearch();
  const a = useRef<PlayerRef>(null), b = useRef<PlayerRef>(null);
  const ref = (side: 'A' | 'B') => side === 'A' ? a : b;
  const renderSwitch = <ReviewSourceSwitch rendered={false} hasRender={!!artifact}/>;
  const rendered = search.view && search.view !== 'stage';
  const modules = video.state === 'ready' ? video.modules : null;
  const round = modules && projectTuningRound(project, modules, path);
  if (modules?.tuning && round) {
    const subject = round.subject;
    const frame = round.subject.kind === 'frame' ? proofFrame(modules.video, round.subject) : undefined;
    if (rendered) return <HasLiveDraft.Provider value>{children}</HasLiveDraft.Provider>;
    return <BoundRound artifact={artifact} tuning={modules.tuning} round={round} size={compositionVideoFormat(modules.video)} frame={frame} inspectionFrame={subject.kind === 'frame' ? candidate => proofFrame(candidate.piece, subject) : undefined} contextLanes={round.subject.kind === 'video' ? tuningContextLanes : undefined} fileReview={artifact ? children : undefined} renderSwitch={renderSwitch}
      readPlayback={() => b.current ? {frame: b.current.getCurrentFrame(), playing: b.current.isPlaying()} : undefined}
      displayed={side => ref(side).current?.getCurrentFrame()}
      renderPicture={pane => <TuningPlayer project={project} round={round} pane={pane} player={ref(pane.side)} />} />;
  }
  const source = still.data;
  const stillRound = source && projectTuningRound(project, source, path);
  const subject = stillRound?.subject;
  if (source?.tuning && stillRound && subject?.kind === 'still') {
    if (rendered) return <HasLiveDraft.Provider value>{children}</HasLiveDraft.Provider>;
    return <BoundRound artifact={artifact} tuning={source.tuning} round={stillRound} size={stillSize(source.stills, subject)} fileReview={artifact ? children : undefined} renderSwitch={renderSwitch}
      renderPicture={pane => <ProjectStillPreview source={source.source} subject={subject} tuningValues={pane.take.values} />} />;
  }
  if (rendered && artifact) return children;
  if (video.state === 'loading' || still.isPending) return <Text>Loading source…</Text>;
  if (!artifact && video.state === 'failed') throw new Error(video.error);
  if (!artifact && still.error) throw still.error;
  return children;
}

function TuningPlayer({ project, round, pane, player }: {
  project: string; round: TuningRoundKey; pane: TuningViewerFrame<unknown>; player: React.RefObject<PlayerRef | null>;
}) {
  const [ready, setReady] = useState(false);
  const previous = useRef<{ started?: number; playing: boolean; frame: number; correction: number }>({playing: false, frame: pane.frame, correction: 0});
  useLayoutEffect(() => {
    const handle = player.current;
    if (!ready || !handle) return;
    const muted = pane.muted || !pane.playing;
    if (muted !== handle.isMuted()) {
      if (muted) handle.mute();
      else handle.unmute();
    }
    const {started, playing, frame, correction} = previous.current;
    const now = performance.now();
    const current = handle.getCurrentFrame();
    const next = { started: pane.playback?.started, playing: pane.playing, frame: pane.frame, correction };
    previous.current = next;
    if (!pane.playing) return;
    if (pane.playback) {
      // Let this player advance its own composition and audio. Seeking to a wall clock while a clip
      // buffers keeps restarting both. Only a new transport command positions the media.
      if (started !== pane.playback.started && current !== pane.playback.from) handle.seekTo(pane.playback.from);
    } else {
      const wrapped = pane.frame < frame;
      const drift = Math.abs(current - pane.frame);
      if (current !== pane.frame && (!handle.isPlaying() || wrapped || (drift > 2 && now - correction > 300))) {
        handle.seekTo(pane.frame);
        next.correction = now;
      }
    }
    if (!handle.isPlaying() && (!pane.playback || !playing || started !== pane.playback.started)) handle.play();
  }, [pane.muted, pane.playing, pane.frame, pane.playback, player, ready]);
  const range = pane.playback?.range;
  const looping = range && range.end > range.from;
  return <ProjectVideoPlayer project={project} tuningSubject={round.subject} tuningValues={pane.take.values}
    onLoadState={load => setReady(load.state === 'ready')} playbackRate={pane.playbackRate} playbackRange={looping ? range : pane.playback && 'full'} frame={pane.playing ? undefined : pane.frame} playerRef={player} />;
}
