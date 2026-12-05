import { Box, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useHotkeys } from '@tanstack/react-hotkeys';
import { Maximize, MessageSquare, Pause, Play, Undo2, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type {
  ResolvedTuning,
  Tuning,
  TuningFrameJob,
  TuningPoint,
  TuningRoundView,
  TuningSeen,
  TuningTake,
  TuningValues,
} from '#lib/platform/tuning/models/tuning.ts';
import { formatReviewTimecode } from '#lib/output/review/models/review-timeline-geometry.ts';
import { TuningNoteRecall } from './tuning-note-recall.tsx';
import type { Evidence, TuningViewerProps } from './tuning-viewer-props.ts';
export type { TuningViewerProps, TuningViewerFrame } from './tuning-viewer-props.ts';
export type { TuningViewerNote } from './tuning-note.ts';
import { composeReviewFrameImage } from './review-mark-paint.ts';
import { useHotkeyLabel } from '#web/shared/ui/use-hotkey-label.ts';
import { TuningWrites } from '../controllers/tuning-writes.ts';
import { TuningCompare } from './tuning-compare.tsx';
import { tuningComparedFrame } from './tuning-compare-clock.ts';
import type { TuningPane } from './tuning-compare-pane.tsx';
import { TuningInspector } from './tuning-inspector.tsx';
import { TuningLanes } from './tuning-lanes.tsx';
import { TuningPictureOverlay, TuningPictureRegions } from './tuning-picture.tsx';
import { TuningPictureChecked } from './tuning-picture-checked.tsx';
import { tuningStrideControls, type TuningRuler } from './tuning-stride-controls.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';
import { useTuningTransport, type TuningJoin } from './use-tuning-transport.ts';

function cachedResolution<P>(tuning: Tuning<P>, round: TuningRoundView['current']['round']) {
  const cache = new WeakMap<TuningValues, ResolvedTuning<P>>();
  return (values: TuningValues) => {
    const existing = cache.get(values);
    if (existing) return existing;
    const candidate = tuning.resolve(round.subject, values);
    cache.set(values, candidate);
    return candidate;
  };
}

/** Mount per round (including source epoch). Rendering a take and recording a landing are independent. */
export function TuningViewer<P>(props: TuningViewerProps<P>) {
  return <TuningReviewSession key={JSON.stringify(props.initial.current.round)} {...props} />;
}

function TuningReviewSession<P>(props: TuningViewerProps<P>) {
  const { tuning, initial, sourceSize, names, review } = props;
  const round = initial.current.round;
  const [writes] = useState(() => new TuningWrites(review, initial));
  const { view, status, message } = useSyncExternalStore(writes.subscribe, writes.snapshot);
  const [draft, setDraft] = useState<TuningValues | null>(null);
  const decided = view.state === 'decided';
  const current = draft ?? view.current.values;
  const resolve = useMemo(() => cachedResolution(tuning, round), [tuning, round]);
  const master = useMemo(() => resolve(current), [current, resolve]);
  const baseline = useMemo(() => resolve(view.original.values), [resolve, view.original.values]);
  const [comparison, setComparison] = useState({ frames: 0, hasCheck: false });
  const frames = Math.max(master.frames, comparison.frames);
  const transport = useTuningTransport(props.initialFrame ?? 0, master.fps, frames);
  const pauseForNote = useEffectEvent(() => transport.pause());
  useEffect(() => {
    if (props.noteToRead) pauseForNote();
  }, [props.noteToRead]);
  const paneNodes = useRef(new Map<TuningPane['side'], HTMLDivElement>());
  const [selected, select] = useState<string | null>(null),
    [target, setTarget] = useState<string | null>(null);
  const [openRequest, openMap] = useState(0);
  const [visible, setVisible] = useState<{ side: TuningSeen['side']; take: TuningTake; editable: boolean } | null>(null);
  const active = visible && !visible.editable ? visible.take.values : current;
  const resolved = useMemo(() => (active === current ? master : resolve(active)), [active, current, master, resolve]);
  const playKey = useHotkeyLabel('Play'),
    noteKey = useHotkeyLabel('Note here');
  const controlsHere = props.noteComposer
    ? resolved.lanes.filter((l) => l.intervals.some((i) => i.from <= transport.frame && transport.frame < i.end)).length
    : 0;
  const contextLanes = props.contextLanes?.(resolved);
  const knob = tuning.knobs.find((k) => k.id === selected);
  const [muted, mute] = useState(false),
    [actual, zoom] = useState(false),
    [pan, setPan] = useState({ x: 0, y: 0 });
  const [present, presentFull] = useState(false);
  const [checked, setChecked] = useState<Extract<TuningFrameJob, { state: 'ready' }> | null>(null);
  const reference = useMemo(
    () => (checked ? { key: `checked-${checked.id}`, label: 'Checked frame', values: checked.request.values } : undefined),
    [checked],
  );
  const [ruler, setRuler] = useState<TuningRuler | null>(null);
  const [history, setHistory] = useState<readonly TuningValues[]>([]);
  const grab = useRef({ values: current, id: '' });
  const point = useRef<{ at: TuningPoint; frame: number } | undefined>(undefined);
  const still = round.subject.kind === 'still' || round.subject.kind === 'frame';
  const paint = !!props.lastChecked && (knob?.live === 'checked-only' || tuning.knobs.every((k) => k.live === 'checked-only'));
  const motion = !still && !paint && !comparison.hasCheck;
  const joinFrame =
    master.lanes.find((l) => l.id === selected)?.grip?.frame ?? master.lanes.find((l) => l.grip)?.grip?.frame ?? master.frames;
  function selectTarget(id: string | null, at?: TuningPoint) {
    transport.pause();
    setTarget(id);
    point.current = at && { at, frame: props.inspectionFrame?.(resolved) ?? transport.frame };
    const located = tuning.knobs.filter((k) => k.placements.some((p) => p.target === id));
    // A scene timing control can be authored without a target; offer it alongside a targeted move in that span.
    const timing =
      id &&
      master.lanes.find(
        (l) => l.grip && located.some((k) => master.lanes.find((r) => r.id === k.id)?.intervals.some((i) => i.from === l.grip?.frame)),
      );
    const spatial = still ? master.grips(transport.frame).find((g) => g.target === id)?.knob : undefined;
    select(spatial ?? (timing ? timing.id : located[0]?.id) ?? tuning.knobs[0]?.id ?? null);
    openMap((n) => n + 1);
  }
  function selectKnob(id: string) {
    const picked = tuning.knobs.find((k) => k.id === id);
    const targets = picked?.placements.flatMap((p) => (p.target ? [p.target] : [])) ?? [];
    if (!target || !targets.includes(target)) {
      const next = targets[0] ?? (picked?.editor.view === 'timing' ? target : null);
      if (next !== target) {
        setTarget(next);
        point.current = undefined;
      }
    }
    select(id);
  }
  function begin(id: string) {
    grab.current = { id, values: current };
    setRuler(null);
    transport.begin();
  }
  function save(values: TuningValues, from: TuningValues) {
    if (JSON.stringify(from) === JSON.stringify(values)) {
      setDraft(null);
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
    transport.pause();
    setDraft(values);
    void writes.write({ kind: 'land', values }).then(
      () => setDraft((old) => (old === values ? null : old)),
      () => setDraft(null),
    );
  }
  const stride =
    ruler && knob
      ? tuningStrideControls(ruler, knob, current, resolve, (next, frame) => {
          save(next, current);
          if (frame !== undefined && motion && ruler.join) {
            const half = Math.round(master.fps / 2);
            transport.replay({
              from: Math.max(0, frame - half),
              end: Math.min(master.frames - 1, frame + half),
              park: frame,
              loop: ruler.join.loop,
            });
          } else if (frame !== undefined) transport.seek(frame);
          else if (motion && ruler.join) transport.replay(ruler.join);
        })
      : undefined;
  function pictureEvidence(take: TuningTake): Evidence | undefined {
    if (checked && take.key === reference?.key) return { ...checked.request, imageHash: checked.imageHash, imageUrl: checked.imageUrl };
    return paint ? props.lastChecked : undefined;
  }
  function liveQuality(values: TuningValues) {
    return tuning.knobs.some((k) => k.live === 'proxy' && values[k.id] !== k.initial) ? 'proxy' : 'draft';
  }
  function seenFrame(take: TuningTake, res: ResolvedTuning<P>) {
    return pictureEvidence(take)?.frame ?? props.inspectionFrame?.(res) ?? tuningComparedFrame(transport.frame, master, res, joinFrame);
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
    take: visible?.take ?? { key: 'current', label: 'Current', values: current },
    editable: visible?.editable ?? true,
    audible: true,
  } as const;
  const signingEvidence = pictureEvidence(activePane.take);
  const canSign = JSON.stringify(signingEvidence?.values ?? activePane.take.values) === JSON.stringify(current);
  function noteHere() {
    note(activePane, undefined, target ?? undefined);
  }
  function togglePlay() {
    if (transport.playing) transport.pause();
    else if (motion) transport.play(transport.frame >= frames - 1 ? 0 : transport.frame);
  }
  useHotkeys(
    props.suspended || props.noteToRead || props.noteComposer
      ? []
      : [
          {
            hotkey: 'ArrowLeft',
            callback: () => transport.seek(transport.frame - 1),
            options: { enabled: motion, meta: { name: 'Previous frame', group: 'playback' } },
          },
          {
            hotkey: 'ArrowRight',
            callback: () => transport.seek(transport.frame + 1),
            options: { enabled: motion, meta: { name: 'Next frame', group: 'playback' } },
          },
          { hotkey: 'N', callback: noteHere, options: { meta: { name: 'Note here', group: 'notes' } } },
          { hotkey: 'Space', callback: togglePlay, options: { meta: { name: 'Play', group: 'playback' } } },
          {
            hotkey: 'Escape',
            callback: () => {
              if (present) presentFull(false);
              else {
                select(null);
                setTarget(null);
              }
            },
            options: { meta: { name: 'Leave full frame', group: 'playback' } },
          },
        ],
  );
  function paneView(pane: TuningPane) {
    const res = pane.take.values === current ? master : resolve(pane.take.values);
    const frame = seenFrame(pane.take, res);
    const evidence = pictureEvidence(pane.take);
    const frameProps = {
      ...pane,
      resolved: res,
      frame,
      playing: transport.playing && motion && frame < res.frames - 1,
      muted: muted || !pane.audible,
    };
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
            props.renderPicture(frameProps)
          )}
          {!present && (
            <TuningPictureOverlay
              resolved={evidence ? resolve(evidence.values) : res}
              editResolution={res}
              baseline={baseline}
              knobs={tuning.knobs}
              values={pane.take.values}
              frame={frame}
              target={target}
              names={names}
              editable={!decided && pane.editable}
              suspended={props.suspended} playing={transport.playing}
              sourceSize={sourceSize}
              onPan={actual ? panBy : undefined}
              onTarget={(id, at) => {
                selectTarget(id, at);
                pauseOnPane(pane, res);
              }}
              onNote={(at) => note(pane, at)}
              onBegin={begin}
              onSelectGrip={(grip) => {
                setTarget(grip.target);
                point.current = { at: grip.at, frame };
                select(grip.knob);
              }}
              onPreview={setDraft}
              onLand={(v, audition) => land(v, grab.current.id, audition)}
              onCancel={() => {
                setDraft(grab.current.values === view.current.values ? null : grab.current.values);
                transport.cancel();
              }}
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
        record={props.noteToRead}
        decided={decided}
        round={round}
        tuning={tuning}
        renderPicture={props.renderPicture}
        apply={(v) => {
          transport.pause();
          setRuler(null);
          save(v, current);
        }}
      />
    );
  return (
    <Box {...stylex.props(s.root)}>
      <Box {...stylex.props(s.main)}>
        <TuningCompare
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
            setVisible({ side, take, editable });
          }}
          quality={(take) => {
            const evidence = pictureEvidence(take);
            if (evidence)
              return JSON.stringify(evidence.values) === JSON.stringify(take.values) ? 'Checked' : 'Last checked · previous values';
            return liveQuality(take.values) === 'proxy' ? 'Proxy' : 'Draft';
          }}
          renderPane={paneView}
        />
        {knob && !present && (
          <TuningInspector
            frame={props.inspectionFrame?.(resolved) ?? transport.frame} onSeek={still ? undefined : transport.seek}
            selected={knob}
            knobs={tuning.knobs}
            names={names}
            target={target}
            values={active}
            resolved={resolved}
            disabled={decided || !activePane.editable}
            scalar={{
              begin: () => begin(knob.id),
              preview: (v) => setDraft({ ...grab.current.values, [knob.id]: v }),
              land: (v) => land({ ...grab.current.values, [knob.id]: v }, knob.id),
              cancel: () => {
                setDraft(grab.current.values === view.current.values ? null : grab.current.values);
                transport.cancel();
              },
            }}
            onClose={() => {
              select(null);
              setTarget(null);
            }}
            onSelect={selectKnob}
            onNote={noteHere}
            stride={stride}
            onEdit={(v) => {
              if (knob.editor.validate(v)) edit(knob.id, { ...current, [knob.id]: v });
            }}
          />
        )}
      </Box>
      {(paint || tuning.knobs.some(k => k.live === 'checked-only')) && !present && (
        <TuningPictureChecked
          review={review}
          request={{ round, values: current, frame: props.inspectionFrame?.(master) ?? transport.frame }}
          onShow={(job) => {
            transport.pause();
            setChecked(job);
          }}
          hasEvidence={!!props.lastChecked || !!checked} previous={!!props.lastChecked && JSON.stringify(current) !== JSON.stringify(props.lastChecked?.values)}
        />
      )}
      <Box {...stylex.props(s.bar)}>
        {!still && (
          <>
            <UnstyledButton
              aria-label={transport.playing ? 'Pause' : 'Play'}
              title={playKey ?? undefined}
              disabled={!motion}
              {...stylex.props(s.button)}
              onClick={togglePlay}
            >
              {transport.playing ? <Pause size={13} /> : <Play size={13} />}
            </UnstyledButton>
            <Text component="span" size="xs" {...stylex.props(s.readout)}>
              {' '}
              {formatReviewTimecode(transport.frame, master.fps)}{' '}
            </Text>
            <Box
              component="input"
              aria-label="Playhead"
              type="range"
              min={0}
              max={frames - 1}
              value={transport.frame}
              onChange={(e) => transport.seek(Number(e.target.value))}
              {...stylex.props(s.scrub)}
            />
            <UnstyledButton aria-label={muted ? 'Unmute' : 'Mute'} {...stylex.props(s.button)} onClick={() => mute(!muted)}>
              {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </UnstyledButton>
          </>
        )}
        {!present && (
          <>
            <UnstyledButton {...stylex.props(s.button)} disabled={decided} onClick={noteHere} title={noteKey ?? undefined}>
              <MessageSquare size={13} /> Note
            </UnstyledButton>
            <UnstyledButton disabled={decided || !history.length || !activePane.editable} {...stylex.props(s.button)} onClick={undo}>
              <Undo2 size={13} /> Undo
            </UnstyledButton>
            <UnstyledButton
              {...stylex.props(s.button)}
              aria-pressed={actual}
              onClick={() => {
                zoom(!actual);
                setPan({ x: 0, y: 0 });
              }}
            >
              {actual ? 'Fit' : '1:1'}
            </UnstyledButton>
          </>
        )}
        <UnstyledButton {...stylex.props(s.button)} aria-label="Full frame" aria-pressed={present} onClick={() => presentFull(!present)}>
          <Maximize size={13} />
        </UnstyledButton>
        {props.unavailableTracks?.length ? (
          <Text size="xs" c="dimmed">
            {props.unavailableTracks.join(', ')} unavailable for this clock
          </Text>
        ) : null}
        <Text
          component="span"
          size="xs"
          role="status"
          {...stylex.props(s.detail, (status === 'failed' || status === 'conflict') && s.error)}
        >
          {message ?? (status === 'saved' ? 'Saved' : '')}
        </Text>
        <UnstyledButton {...stylex.props(s.button)} disabled={decided || !canSign || !!draft || status === 'saving' || status === 'failed'}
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
      </Box>
      {!present && (
        <Box {...stylex.props(s.dock)}>
          {props.noteComposer && (
            <>
              {props.noteComposer}
              {controlsHere > 0 && (
                <UnstyledButton {...stylex.props(s.mapLink)} onClick={() => openMap((n) => n + 1)}>
                  {controlsHere} {controlsHere === 1 ? 'control' : 'controls'} here
                </UnstyledButton>
              )}
            </>
          )}
          {still && props.formatStrip}
          {still ? (
            <TuningPictureRegions
              resolved={resolved}
              knobs={tuning.knobs}
              frame={props.inspectionFrame?.(resolved) ?? transport.frame}
              target={target}
              names={names}
              onTarget={selectTarget}
            />
          ) : (
            <TuningLanes
              motionEnabled={motion}
              contextLanes={contextLanes} onLoopChange={transport.setJoinLoop}
              knobs={tuning.knobs}
              resolved={resolved}
              baseline={baseline}
              resolve={resolve}
              values={active}
              frame={transport.frame}
              selected={selected}
              target={target ?? undefined}
              disabled={decided || !activePane.editable}
              openRequest={openRequest}
              onSelect={selectKnob}
              onSeek={transport.seek}
              onBegin={() => begin(selected ?? '')}
              onPreview={(v, f) => {
                setDraft(v);
                transport.seek(f, resolve(v).frames);
              }}
              onCancel={() => {
                setDraft(grab.current.values === view.current.values ? null : grab.current.values);
                transport.cancel();
              }}
              onLand={land}
              onReplay={(join) => {
                if (motion) transport.replay(join, transport.playing);
              }}
            />
          )}
        </Box>
      )}
    </Box>
  );
}
