import { sameTuningValue } from '#lib/platform/tuning/models/tuning-values.ts';
import { tuningTime } from './tuning-time.ts';
import { Box, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useTuningPlaybackHotkeys } from './use-tuning-playback-hotkeys.ts';
import { TuningRoundArrival } from './tuning-round-arrival.tsx';
import { TuningToolbar } from './tuning-toolbar.tsx';
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type {
  ResolvedTuning,
  TuningKnob,
  TuningPoint,
  TuningSeen,
  TuningTake,
  TuningValues,
} from '#lib/platform/tuning/models/tuning.ts';
import { TuningVideoThumbnail } from './tuning-video-thumbnail.tsx';
import { TuningNoteRecall } from './tuning-note-recall.tsx';
import { useTuningEvidence } from './use-tuning-evidence.ts';
import type { TuningViewerProps } from './tuning-viewer-props.ts';
export type { TuningViewerProps, TuningViewerFrame } from './tuning-viewer-props.ts';
export type { TuningViewerNote } from './tuning-note.ts';
import { composeReviewFrameImage } from './review-mark-paint.ts';
import { TuningWrites } from '../controllers/tuning-writes.ts';
import { TuningCompare } from './tuning-compare.tsx';
import { controlComparisonAudition, stageTake, tuningComparedFrame } from './tuning-compare-clock.ts';
import type { TuningPane } from './tuning-compare-pane.tsx';
import { TuningInspector } from './tuning-inspector.tsx';
import { tuningEditFrames, tuningTargetEdges } from './tuning-lane-clock.ts';
import { TuningLanes } from './tuning-lanes.tsx';
import { TuningPictureOverlay, TuningPictureRegions } from './tuning-picture.tsx';
import { TuningPoseBreakages } from './tuning-pose-breakages.tsx';
import { TuningPictureChecked } from './tuning-picture-checked.tsx';
import { TuningStrideButtons } from './tuning-stride-buttons.tsx';
import { tuningStrideControls, type TuningRuler, type TuningStrideStep } from './tuning-stride-controls.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';
import { useTuningResolution } from './use-tuning-resolution.ts';
import { useTuningTransport, type TuningJoin } from './use-tuning-transport.ts';

/** Mount per round (including source epoch). Rendering a take and recording a landing are independent. */
export function TuningViewer<P>(props: TuningViewerProps<P>) {
  return <TuningReviewSession key={JSON.stringify(props.initial.current.round)} {...props} />;
}

function TuningReviewSession<P>(props: TuningViewerProps<P>) {
  const { tuning, initial, sourceSize, names, review } = props;
  const round = initial.current.round;
  const [loaded] = useState(initial.current.values);
  const [writes] = useState(() => new TuningWrites(review, initial));
  const { view, status, message } = useSyncExternalStore(writes.subscribe, writes.snapshot);
  const [draft, setDraft] = useState<TuningValues | null>(null);
  const decided = view.state === 'decided';
  const [trial, tryStride] = useState<TuningValues | null>(null);
  const landed = draft ?? view.current.values;
  const current = trial ?? landed;
  const { resolve, validateEdit, candidateError, clearCandidateError } = useTuningResolution(tuning, round.subject);
  const master = useMemo(() => resolve(current), [current, resolve]);
  const baseline = useMemo(() => resolve(view.original.values), [resolve, view.original.values]);
  const [comparison, setComparison] = useState({ frames: 0, hasCheck: false });
  const compareControl = useRef<(knob: TuningKnob) => void>(null);
  const [judging, setJudging] = useState(false);
  const [visible, setVisible] = useState<{ side: TuningSeen['side']; take: TuningTake; editable: boolean } | null>(null);
  const comparing = judging || visible?.editable === false;
  const frames = comparing ? Math.max(master.frames, comparison.frames) : master.frames;
  const transport = useTuningTransport(props.initialFrame ?? 0, master.fps, frames, comparing && !props.renderStage ? undefined : props.readPlayback);
  const pauseForNote = useEffectEvent(() => transport.pause());
  useEffect(() => {
    if (props.noteToRead) pauseForNote();
  }, [props.noteToRead]);
  const paneNodes = useRef(new Map<TuningPane['side'], HTMLDivElement>());
  const [selection, select] = useState<string | undefined>(() =>
    master.lanes.find(l => l.intervals.some(span => span.from <= transport.frame && transport.frame < span.end))?.id),
    [pickedTarget, setTarget] = useState<string | null>();
  const [inspector, inspect] = useState(true);
  const [targetsVisible, showTargets] = useState(round.subject.kind === 'still' || round.subject.kind === 'frame');
  const active = visible && !visible.editable ? visible.take.values : current;
  const resolved = useMemo(() => (active === current ? master : resolve(active)), [active, current, master, resolve]);
  const controlsHere = props.noteComposer
    ? resolved.lanes.filter((l) => l.intervals.some((i) => i.from <= transport.frame && transport.frame < i.end)).length
    : 0;
  const makeContext = props.contextLanes;
  const contextLanes = useMemo(() => makeContext?.(resolved), [makeContext, resolved]);
  const [muted, mute] = useState(false),
    [actual, zoom] = useState(false),
    [pan, setPan] = useState({ x: 0, y: 0 });
  const [present, presentFull] = useState(false);
  const [ruler, setRuler] = useState<TuningRuler | null>(null);
  const [history, setHistory] = useState<readonly TuningValues[]>([]);
  const grab = useRef<{ values: TuningValues; id: string; prior: TuningRuler | null }>({ values: current, id: '', prior: null });
  const point = useRef<{ at: TuningPoint; frame: number } | undefined>(undefined);
  const still = round.subject.kind === 'still' || round.subject.kind === 'frame';
  const evidenceFrame = props.inspectionFrame?.(resolved) ?? transport.frame;
  const available = still ? tuning.knobs.filter(k => {
    if (k.editor.view === 'timing') return false;
    if (resolved.grips(evidenceFrame).some(g => g.knob === k.id)) return true;
    if (k.placements.length && !k.placements.some(p => !p.target || resolved.region(p.target, evidenceFrame))) return false;
    const intervals = resolved.lanes.find(l => l.id === k.id)?.intervals;
    return !intervals?.length || intervals.some(i => i.from <= evidenceFrame && evidenceFrame < i.end);
  }) : tuning.knobs;
  const knob = available.find(k => k.id === selection) ?? available[0];
  const selected = knob?.id ?? null;
  const placements = knob?.placements.flatMap(p => p.target ? [p.target] : []) ?? [];
  const projected = pickedTarget && placements.includes(pickedTarget) && resolved.region(pickedTarget, evidenceFrame)
    ? pickedTarget : placements.find(id => resolved.region(id, evidenceFrame)) ?? placements[0] ?? null;
  const target = pickedTarget === null ? null : projected;
  const { setChecked, reference, lastProof, paint, proofValues, pictureEvidence, liveQuality } =
    useTuningEvidence(tuning.knobs, knob, evidenceFrame, props.lastChecked);
  const motion = !still && !paint && !comparison.hasCheck;
  const joinFrame =
    master.lanes.find((l) => l.id === selected)?.grip?.frame ?? master.lanes.find((l) => l.grip)?.grip?.frame ?? master.frames;
  function toggleIndex() {
    if (!inspector && !knob) select(available[0]?.id);
    inspect(!inspector);
  }
  function selectTarget(id: string | null, at?: TuningPoint) {
    setTarget(id);
    if (!id) { point.current = undefined; return; }
    point.current = at && { at, frame: evidenceFrame };
    const located = available.filter((k) => k.placements.some((p) => p.target === id));
    const timing = !still && id ? tuningTargetEdges(master, located)[0] : undefined;
    const spatial = still ? master.grips(props.inspectionFrame?.(master) ?? transport.frame).find((g) => g.target === id)?.knob : undefined;
    select(spatial ?? (timing?.id ?? located[0]?.id) ?? available[0]?.id);
  }
  function selectKnob(id: string) {
    const picked = tuning.knobs.find((k) => k.id === id);
    const targets = picked?.placements.flatMap((p) => (p.target ? [p.target] : [])) ?? [];
    if (!target || !targets.includes(target)) {
      const next = targets[0] ?? null;
      if (next !== target) {
        setTarget(next);
        point.current = undefined;
      }
    }
    select(id);
  }
  function previewEdit(values: TuningValues, frame?: number) {
    const candidate = validateEdit(values);
    if (!candidate) return;
    setDraft(values);
    if (!still && frame !== undefined) transport.preview(frame, candidate.frames);
  }
  function begin(id: string) {
    clearCandidateError();
    grab.current = { id, values: current, prior: ruler };
    setRuler({ id, from: current, to: current });
    transport.begin();
  }
  function cancelEdit(keepError = false) {
    if (!keepError) clearCandidateError();
    setDraft(sameTuningValue(grab.current.values, view.current.values) ? null : grab.current.values);
    setRuler(grab.current.prior);
    transport.cancel();
  }
  function save(values: TuningValues, from: TuningValues) {
    if (sameTuningValue(from, values)) {
      setDraft(sameTuningValue(from, view.current.values) ? null : from);
      return;
    }
    setHistory((stack) => [...stack, from]);
    setDraft(values);
    void writes.write({ kind: 'land', values }).then(
      () => setDraft((latest) => (latest === values ? null : latest)),
      () => setDraft(null),
    );
  }
  function land(values: TuningValues, id: string, join?: TuningJoin) {
    if (!validateEdit(values)) { cancelEdit(true); return; }
    const from = grab.current.values;
    setRuler({ from, to: values, id, join });
    save(values, from);
    transport.land(motion ? join : undefined);
  }
  function edit(id: string, values: TuningValues) {
    begin(id);
    land(values, id);
  }
  function undo() {
    const values = history.at(-1);
    setHistory((stack) => stack.slice(0, -1));
    if (!values) return;
    setRuler(null);
    setDraft(values);
    void writes.write({ kind: 'land', values }).then(
      () => setDraft((old) => (old === values ? null : old)),
      () => setDraft(null),
    );
  }
  const stride = useMemo(() => ruler && knob ? tuningStrideControls(ruler, knob, landed, resolve) : undefined,
    [ruler, knob, landed, resolve]);
  function auditionStride(step: TuningStrideStep, held: boolean) {
    if (step.frame === undefined) {
      if (motion && ruler?.join) transport.replay({ ...ruler.join, loop: held || ruler.join.loop });
      return;
    }
    if (motion && ruler?.join) {
      const half = Math.round(master.fps / 2);
      transport.replay({ from: Math.max(0, step.frame - half), end: Math.min(master.frames - 1, step.frame + half),
        park: step.frame, loop: held || ruler.join.loop });
    } else transport.seek(step.frame);
  }
  const strideActions = stride && !decided && <TuningStrideButtons steps={stride} audition={step => {
    if (!validateEdit(step.values)) return;
    transport.begin(); tryStride(step.values); auditionStride(step, true);
  }} cancel={() => { tryStride(null); transport.cancel(); }} accept={step => {
    tryStride(null); if (!validateEdit(step.values)) return;
    save(step.values, landed); auditionStride(step, false);
  }} />;
  const previousEdge = ruler ? resolve(ruler.from).lanes.find(l => l.id === ruler.id)?.grip?.frame : undefined;
  function candidateFrame(res: ResolvedTuning<P>) {
    return props.inspectionFrame?.(res) ?? tuningComparedFrame(transport.frame, master, res, joinFrame);
  }
  function seenFrame(take: TuningTake, res: ResolvedTuning<P>) {
    return pictureEvidence(take)?.frame ?? candidateFrame(res);
  }
  function pauseOnPane(pane: TuningPane, res: ResolvedTuning<P>) {
    const planned = seenFrame(pane.take, res);
    const seen = pictureEvidence(pane.take)?.frame ?? props.displayedFrame?.(pane.side) ?? planned;
    transport.seek(transport.frame + ((seen - planned) * master.fps) / res.fps);
    return seen;
  }
  function note(pane: TuningPane, clicked?: TuningPoint, id?: string) {
    if (decided) return;
    const evidence = pictureEvidence(pane.take);
    const res = resolve(pane.take.values);
    const frame = pauseOnPane(pane, res);
    const projection = id ? (evidence ? resolve(evidence.values) : res).region(id, frame) : null;
    const picked = id && point.current?.frame === frame ? point.current.at : undefined;
    const at = clicked ?? picked ?? (projection ? { x: projection.x + projection.width / 2, y: projection.y + projection.height / 2 } : undefined);
    let capture = props.capturePicture?.({ ...pane, resolved: res, frame, muted: true, playing: false }, at);
    if (evidence) {
      const plate = new Image();
      plate.src = evidence.imageUrl;
      capture = async (marks) => {
        await plate.decode();
        return composeReviewFrameImage(plate, { point: at, marks, transparent: false });
      };
    }
    props.onNote(
      {
        point: at,
        takeLabel: pane.take.label,
        context: {
          snapshot: { ...view.current, values: evidence?.values ?? pane.take.values },
          seen: { side: pane.side, frame, quality: evidence ? 'checked' : liveQuality(pane.take.values), ...(evidence && { imageHash: evidence.imageHash }) },
          ...(id && { target: id }),
        },
      },
      capture, writes.acceptNote,
    );
  }
  const activePane = {
    side: visible?.side ?? 'B',
    take: visible && !visible.editable ? visible.take : { key: 'current', label: 'Current', values: current },
    editable: visible?.editable ?? true,
    audible: true,
  } as const;
  const signingEvidence = pictureEvidence(activePane.take);
  const canSign = sameTuningValue(signingEvidence?.values ?? activePane.take.values, current);
  const proofFrame = activePane.take.key === reference?.key && signingEvidence ? signingEvidence.frame : candidateFrame(resolved);
  const proofRequest = { round, values: activePane.take.values, frame: proofFrame };
  function noteHere() {
    note(activePane, undefined, target ?? undefined);
  }
  function togglePlay() {
    if (transport.playing) transport.pause();
    else if (motion) transport.play(transport.frame >= frames - 1 ? 0 : transport.frame);
  }
  const edits = useMemo(() => tuningEditFrames(resolved, contextLanes?.find(row => row.label === 'Scenes')), [resolved, contextLanes]);
  let escape;
  if (props.noteToRead) escape = { name: 'Leave note', run: props.noteToRead.close };
  else if (present) escape = { name: 'Leave full frame', run: () => presentFull(false) };
  else if (inspector || target) escape = { name: 'Close inspector', run: () => { inspect(false); setTarget(null); } };
  useTuningPlaybackHotkeys({
    transport, frames, edits, playable: motion && !props.noteToRead, editing: !!(props.suspended || props.noteToRead || props.noteComposer),
    togglePlay, note: noteHere, escape: props.noteComposer ? undefined : escape,
  });
  function thumbnail(take: TuningTake, frame: number) {
    const proof = pictureEvidence(take);
    if (proof) return <Box component="img" src={proof.imageUrl} alt={`Checked ${proofValues(proof.values)} · ${tuningTime(proof.frame, resolve(proof.values).fps)}`} {...stylex.props(s.image)} />;
    const stillFrame = {take, resolved: resolve(take.values), side: 'B', audible: false, muted: true, editable: false, playing: false, frame} as const;
    if (props.renderThumbnail) return props.renderThumbnail(stillFrame);
    if (round.subject.kind === 'still') return props.renderPicture(stillFrame);
    return <TuningVideoThumbnail round={round} values={take.values} frame={frame} size={sourceSize} />;
  }
  function paneView(pane: TuningPane, peer?: TuningPane, follower = false) {
    const res = pane.take.values === current ? master : resolve(pane.take.values);
    const frame = seenFrame(pane.take, res);
    const evidence = pictureEvidence(pane.take);
    const playback = pane.editable ? transport.playback : undefined;
    const advances = playback ? !playback.range || playback.range.from !== playback.range.end : frame < res.frames - 1;
    const frameProps = {
      playback,
      ...pane,
      resolved: res,
      frame,
      // Reverse shuttling presents successive paused frames. Native media plays the forward shuttle.
      playing: transport.rate > 0 && motion && advances,
      playbackRate: Math.max(1, transport.rate),
      muted: muted || !pane.audible,
    };
    const stage = !still && props.renderStage && !comparison.hasCheck && !evidence ? props.renderStage({
      screen: follower, take: stageTake(pane, resolve, master, joinFrame), peer: peer && stageTake(peer, resolve, master, joinFrame), fps: master.fps, frames, frame: transport.frame,
      selection: selected ?? undefined, rate: motion ? transport.rate : 0, muted, playback: transport.playback,
    }) : undefined;
    const ratio = sourceSize.width / sourceSize.height;
    const width = actual ? `${sourceSize.width / window.devicePixelRatio}px` : `min(100cqw, ${ratio * 100}cqh)`;
    const panBy = (dx: number, dy: number) => {
      const node = paneNodes.current.get(pane.side);
      if (!node || !actual) return;
      const maxX = Math.max(0, (sourceSize.width / devicePixelRatio - node.clientWidth) / 2);
      const maxY = Math.max(0, (sourceSize.height / devicePixelRatio - node.clientHeight) / 2);
      setPan((old) => ({ x: Math.max(-maxX, Math.min(maxX, old.x + dx)), y: Math.max(-maxY, Math.min(maxY, old.y + dy)) }));
    };
    return (
      <Box
        ref={(node) => {
          if (node) paneNodes.current.set(pane.side, node);
          else paneNodes.current.delete(pane.side);
        }}
        onWheel={(e) => panBy(-e.deltaX, -e.deltaY)}
        {...stylex.props(s.pane)}
      >
        <Box {...stylex.props(s.media, s.fit(width, ratio, actual ? pan.x : 0, actual ? pan.y : 0))}>
          {evidence ? (
            <Box component="img" {...stylex.props(s.image)} src={evidence.imageUrl} alt="Last checked frame" />
          ) : (
            stage ?? props.renderPicture(frameProps)
          )}
          <TuningPoseBreakages resolved={evidence ? resolve(evidence.values) : res} frame={frame} />
          {evidence && <Text size="xs" {...stylex.props(s.evidence)}>Checked {proofValues(evidence.values)} · {tuningTime(evidence.frame, resolve(evidence.values).fps)}{JSON.stringify(evidence.values) !== JSON.stringify(pane.take.values) && ` · Requested ${proofValues(pane.take.values)}`}</Text>}
          {(judging || !pane.editable) && !present && !decided && <Box aria-label={`Note on ${pane.take.label}`} {...stylex.props(s.noteSurface)}
            onClick={e => {
              const box = e.currentTarget.getBoundingClientRect();
              note(pane, {x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height});
            }} />}
          {!present && !judging && pane.editable && (
            <TuningPictureOverlay
              resolved={evidence ? resolve(evidence.values) : res}
              editResolution={res}
              selectedProperty={selected}
              requested={evidence && JSON.stringify(evidence.values) !== JSON.stringify(pane.take.values) ? proofValues(pane.take.values) : undefined}
              stride={ruler && strideActions ? { id: ruler.id, actions: strideActions } : undefined}
              baseline={baseline}
              knobs={available}
              values={pane.take.values}
              frame={frame}
              target={target}
              names={names}
              editable={!decided && pane.editable}
              suspended={props.suspended || transport.playing || (!!draft && tuning.knobs.some(k => k.id === ruler?.id && k.editor.view === 'timing'))}
              sourceSize={sourceSize}
              onPan={actual ? panBy : undefined}
              onTarget={selectTarget}
              onNoteHere={noteHere}
              onNote={(at) => note(pane, at)}
              onBegin={begin}
              onSelectGrip={(grip) => {
                setTarget(grip.target);
                point.current = { at: grip.at, frame };
                select(grip.knob);
              }}
              onPreview={previewEdit}
              onLand={(v, audition) => land(v, grab.current.id, audition)}
              onCancel={cancelEdit}
            />
          )}
          {props.renderMarks?.(frameProps)}
        </Box>
      </Box>
    );
  }
  if (props.noteToRead)
    return (
      <TuningNoteRecall
        record={props.noteToRead} sourceSize={sourceSize}
        decided={decided}
        round={round}
        tuning={tuning}
        renderPicture={props.renderPicture}
        apply={(v) => {
          if (!validateEdit(v)) return;
          transport.pause();
          setRuler(null);
          save(v, current);
        }}
      />
    );
  return (
    <Box {...stylex.props(s.root)}>
      <Box {...stylex.props(s.main)}>
        <TuningCompare controlComparison={compareControl}
          onJudging={(open, control) => {
            setJudging(open);
            const range = open && motion && control && controlComparisonAudition(control, current, master, resolve, joinFrame, transport.frame);
            if (range) transport.playLoop(range);
            else if (open) transport.pause();
          }}
          matchesEvidence={take => {
            const evidence = pictureEvidence(take);
            return !evidence || JSON.stringify(evidence.values) === JSON.stringify(take.values);
          }}
          sheet={{ timeFor: (take, frame) => tuningTime(frame, resolve(take.values).fps), cue: transport.frame, ratio: sourceSize.width / sourceSize.height, frameFor: (take, cue) => {
            const res = resolve(take.values);
            return pictureEvidence(take)?.frame ?? props.inspectionFrame?.(res) ?? tuningComparedFrame(cue, master, res, joinFrame);
          }, render: thumbnail }}
          targetsVisible={targetsVisible}
          onTargets={() => showTargets(!targetsVisible)}
          view={view}
          current={current}
          onSlotsChange={(takes) => {
            const lengths = takes
              .filter((t) => t.key !== 'current')
              .map((t) => {
                const other = resolve(t.values);
                return Math.ceil((other.frames * master.fps) / other.fps);
              });
            const extent = Math.max(0, ...lengths),
              hasCheck = takes.some((t) => t.key === reference?.key);
            setComparison((old) => (old.frames === extent && old.hasCheck === hasCheck ? old : { frames: extent, hasCheck }));
          }}
          write={async (change) => {
            await writes.write(change);
            const lands = change.kind === 'land' || (change.kind === 'pair' && change.answer !== 'indistinguishable');
            if (lands) {
              setHistory((stack) => [...stack, current]);
              setDraft(null);
              setRuler(null);
            }
          }}
          hotkeysEnabled={!props.suspended && !props.noteComposer}
          reference={reference}
          fullFrame={present}
          motionEnabled={motion}
          onViewChange={(side, take, editable) => {
            if (visible?.take.key !== take.key || visible.side !== side) setRuler(null);
            setVisible(old => old?.side === side && old.editable === editable && (editable || old.take === take) ? old : { side, take, editable });
          }}
          quality={(take) => {
            const evidence = pictureEvidence(take);
            if (evidence) return `Checked ${proofValues(evidence.values)} · ${tuningTime(evidence.frame, resolve(evidence.values).fps)}`;
            return liveQuality(take.values) === 'proxy' ? 'Proxy' : 'Draft';
          }}
          renderPane={paneView}
        />
        {inspector && !present && !judging && (
          <TuningInspector onCompare={control => compareControl.current?.(control)}
            onSeek={still ? undefined : transport.locate}
            groups={tuning.groups}
            selected={knob}
            knobs={available}
            presets={tuning.presets}
            values={active}
            loaded={loaded}
            baked={initial.original.values}
            resolved={resolved}
            disabled={decided || !activePane.editable}
            begin={begin}
            frame={evidenceFrame}
            preview={(id, value, frame) => previewEdit({ ...grab.current.values, [id]: value }, frame)}
            land={(id, value) => land({ ...grab.current.values, [id]: value }, id)}
            cancel={cancelEdit}
            onClose={() => inspect(false)}
            onSelect={id => {
              selectKnob(id);
              const runs = resolved.lanes.find(l => l.id === id)?.intervals;
              if (!still && runs?.length && !runs.some(i => i.from <= transport.frame && transport.frame < i.end))
                transport.locate(runs[0].from);
            }}
            onNote={noteHere}
            onEdit={edit}
          />
        )}
      </Box>
      <TuningToolbar transport={transport} video={!still} fps={master.fps} motion={motion}
        togglePlay={togglePlay} muted={muted} toggleMute={() => mute(!muted)} present={present} toggleFull={() => presentFull(!present)}
        decided={decided} noteHere={noteHere} canUndo={!decided && !!history.length && activePane.editable} undo={undo}
        actual={actual} toggleZoom={() => { zoom(!actual); setPan({ x: 0, y: 0 }); }}>
        {!present && !judging && <UnstyledButton {...stylex.props(s.button)} aria-expanded={inspector} onClick={toggleIndex}>
          {inspector ? 'Hide controls' : 'Show controls'}
        </UnstyledButton>}
        <Box hidden={present}>
          <TuningPictureChecked
            timeFor={(request) => tuningTime(request.frame, resolve(request.values).fps)} describe={proofValues}
            review={review}
            request={proofRequest}
            capture={() => {
              const actualFrame = !signingEvidence && props.displayedFrame?.(activePane.side);
              return { ...proofRequest, frame: typeof actualFrame === 'number' ? Math.min(resolved.frames - 1, Math.max(0, actualFrame)) : proofFrame };
            }}
            onShow={(job) => {
              transport.pause();
              setChecked({ ...job });
            }}
            hasEvidence={!!lastProof} previous={!!lastProof && !sameTuningValue(activePane.take.values, lastProof.values)}
          />
        </Box>
        {props.unavailableTracks?.length ? (
          <Text size="xs" c="dimmed">
            {props.unavailableTracks.join(', ')} unavailable in this view
          </Text>
        ) : null}
        {candidateError && <Text size="xs" role="alert" {...stylex.props(s.detail, s.error)}>{candidateError}</Text>}
        <Text
          component="span"
          size="xs"
          role="status"
          {...stylex.props(s.detail, (status === 'failed' || status === 'conflict') && s.error)}
        >
          {message ?? (status === 'saved' ? 'Saved' : '')}
        </Text>
        <UnstyledButton {...stylex.props(s.button)} disabled={decided || !canSign || !!draft || !!trial || status === 'saving' || status === 'failed'}
          onClick={() => void writes.write({ kind: 'sign', values: current, seen: { side: activePane.side,
            frame: pauseOnPane(activePane, master), quality: signingEvidence ? 'checked' : liveQuality(current),
            ...(signingEvidence && { imageHash: signingEvidence.imageHash }) } }).catch((error: Error) => console.error(error.message))}>
          {view.state === 'decided' ? 'Signed' : 'Sign off'}
        </UnstyledButton>
        {status === 'failed' && (
          <UnstyledButton {...stylex.props(s.button)} onClick={writes.retry}>
            Retry
          </UnstyledButton>
        )}
      </TuningToolbar>
      {!present && (
        <Box {...stylex.props(s.dock)}>
          {!judging && !props.noteComposer && props.roundHistory && <TuningRoundArrival {...props.roundHistory}
            fps={resolved.fps} round={round} knobs={tuning.knobs} carryIssues={view.carryIssues} selectControl={id => {
            const spans = resolved.lanes.find(lane => lane.id === id)?.intervals;
            if (spans?.length && !spans.some(span => span.from <= transport.frame && transport.frame < span.end)) transport.locate(spans[0].from);
            selectKnob(id);
            inspect(true);
          }} />}
          {props.noteComposer && (
            <>
              {props.noteComposer}
              {controlsHere > 0 && (
                <UnstyledButton {...stylex.props(s.mapLink)} onClick={() => {
                  const first = resolved.lanes.find(l => l.intervals.some(i => i.from <= transport.frame && transport.frame < i.end));
                  if (first) selectKnob(first.id);
                  inspect(true);
                }}>
                  {controlsHere} {controlsHere === 1 ? 'control' : 'controls'} here
                </UnstyledButton>
              )}
            </>
          )}
          {still && props.formatStrip}
          {!judging && targetsVisible && (
            <TuningPictureRegions
              resolved={resolved}
              knobs={available}
              frame={props.inspectionFrame?.(resolved) ?? transport.frame}
              target={target}
              names={names}
              onTarget={selectTarget}
            />
          )}

          {!still && (
            <TuningLanes
              rulerOnly={judging}
              timelineFrames={frames}
              transport={transport}
              shortcutsEnabled={!props.suspended && !props.noteComposer && !props.noteToRead}
              groupId={tuning.groups.find(g => g.knobs.some(k => k.id === selected))?.id}
              presets={tuning.presets}
              stride={strideActions}
              previousEdge={previousEdge}
              motionEnabled={motion}
              contextLanes={contextLanes}
              knobs={available}
              resolved={judging ? master : resolved}
              baseline={baseline}
              resolve={resolve}
              values={active}
              frame={transport.frame}
              selected={selected}
              disabled={decided || !activePane.editable}
              indexOpen={inspector}
              onSelect={selectKnob}
              onSeek={transport.seek}
              onBegin={begin}
              onPreview={previewEdit}
              onCancel={cancelEdit}
              onLand={land}
            />
          )}
        </Box>
      )}
    </Box>
  );
}
