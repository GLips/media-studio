import { Box } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { nextReviewGuideSet } from '#lib/output/review/models/review-guides.ts';
import { moveReviewMark, reviewMarkIndexAt, reviewMarkOf, reviewUnitPoint } from '#lib/output/review/models/review-marks.ts';
import type { ReviewMark, ReviewPoint } from '#lib/output/review/models/review-threads.ts';
import { reviewMediaUrl } from '#web/shared/media-urls.ts';
import { colors } from '#web/shared/ui/theme.stylex.ts';
import { ReviewCompareView, ReviewVersionTag } from './review-compare-view.tsx';
import { pinReviewDraft, toggleReviewDraw } from './review-draft-pin.ts';
import { ReviewDrawStrip } from './review-draw-strip.tsx';
import { ReviewGuidesOverlay } from './review-guides-overlay.tsx';
import { useReviewScreen, type ReviewScreenValue } from './review-screen-context.tsx';
import { ReviewSliceLayer } from './review-slice-layer.tsx';
import { ReviewStageMarks } from './review-stage-marks.tsx';
import { REVIEW_MEDIA_ATTRIBUTE } from './review-mark-paint.ts';
import { reviewIsProofed, reviewProofGroundStyles, useReviewProofGround } from './use-review-proof-ground.ts';
import { reviewVersionLabelOf, useReviewRenderVersions, type ReviewComparedVersion } from './use-review-render-versions.ts';
import { useReviewStageHotkeys, type ReviewDrawTool } from './use-review-stage-hotkeys.ts';
import { useReviewStageZoom, type ReviewStageRect } from './use-review-stage-zoom.ts';
import { useReviewSplices } from './use-review-threads.ts';

/** How far, in CSS pixels, a press may travel and still be a click that pins rather than a drag that pans. */
const REVIEW_PRESS_SLOP = 3;
/** How near a stroke, in CSS pixels, the select tool's press must land to pick it up. */
const REVIEW_SELECT_REACH = 10;

const styles = stylex.create({
  stage: { position: 'relative', height: '100%', width: '100%', backgroundColor: colors.screen, overflow: 'hidden', touchAction: 'none' },
  frame: { position: 'absolute', overflow: 'hidden' },
  at: (left: number, top: number, width: number, height: number) => ({ left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` }),
  // Until the stage is measured and the frame's size known, the media fills the stage, letterboxed by the browser.
  unmeasured: { inset: 0 },
  media: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', display: 'block' },
  hidden: { opacity: 0 },
  pins: { cursor: 'crosshair' },
  selecting: { cursor: 'default' },
  // At 1:1 the frame pans: grab says so, though a click without a drag still pins.
  pannable: { cursor: 'grab' },
  grab: { cursor: 'grabbing' },
});

type ReviewStageGesture =
  | { kind: 'press'; x: number; y: number }
  | { kind: 'pan'; x: number; y: number }
  | { kind: 'draw'; start: ReviewPoint; points: ReviewPoint[] }
  | { kind: 'move'; index: number; start: ReviewPoint; mark: ReviewMark };

/** Where a pointer is on the frame box it's over, in 0–1 frame units. */
function reviewStagePointOf(e: PointerEvent<HTMLElement>) {
  const box = e.currentTarget.getBoundingClientRect();
  return reviewUnitPoint((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
}

type ReviewStagePanning = { readonly pannable: boolean; readonly panBy: (dx: number, dy: number) => void };

/**
 * The frame box's pointer: on the stage a click pins the draft and, at 1:1, a drag or the wheel pans; in draw mode a
 * drag strokes with the tool, or with `select` picks the stroke under it (`onSelect`) and drags it along. Answers the
 * stroke being dragged out, for the marks layer to draw.
 */
function useReviewStagePointer(screen: ReviewScreenValue, tool: ReviewDrawTool, zoom: ReviewStagePanning, onSelect: (index: number | null) => void) {
  const [live, setLive] = useState<ReviewMark | null>(null);
  const [panning, setPanning] = useState(false);
  const gesture = useRef<ReviewStageGesture | null>(null);
  const end = () => {
    gesture.current = null;
    setLive(null);
    setPanning(false);
  };
  return {
    live,
    panning,
    handlers: {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        if (screen.mode !== 'draw') {
          gesture.current = { kind: 'press', x: e.clientX, y: e.clientY };
          return;
        }
        const start = reviewStagePointOf(e);
        if (tool === 'select') {
          const box = e.currentTarget.getBoundingClientRect();
          const index = reviewMarkIndexAt(screen.draft.marks, start, { w: box.width, h: box.height }, REVIEW_SELECT_REACH);
          onSelect(index < 0 ? null : index);
          if (index >= 0) gesture.current = { kind: 'move', index, start, mark: screen.draft.marks[index] };
          return;
        }
        if (!screen.draft.isOpen) pinReviewDraft(screen);
        gesture.current = { kind: 'draw', start, points: [start] };
      },
      onPointerMove(e: PointerEvent<HTMLElement>) {
        const g = gesture.current;
        if (!g) return;
        if (g.kind === 'move') {
          const at = reviewStagePointOf(e);
          screen.draft.replaceMark(g.index, moveReviewMark(g.mark, at.x - g.start.x, at.y - g.start.y));
          return;
        }
        if (g.kind === 'draw') {
          // A draw gesture only starts on a drawing tool; the check narrows `tool` for reviewMarkOf.
          if (tool === 'select') return;
          const at = reviewStagePointOf(e);
          g.points.push(at);
          setLive(tool === 'path' ? { kind: 'path', points: [...g.points] } : reviewMarkOf(tool, g.start, at, g.points));
          return;
        }
        if (g.kind === 'press' && (!zoom.pannable || Math.hypot(e.clientX - g.x, e.clientY - g.y) <= REVIEW_PRESS_SLOP)) return;
        zoom.panBy(e.clientX - g.x, e.clientY - g.y);
        gesture.current = { kind: 'pan', x: e.clientX, y: e.clientY };
        setPanning(true);
      },
      onPointerUp(e: PointerEvent<HTMLElement>) {
        const g = gesture.current;
        if (g?.kind === 'press') pinReviewDraft(screen, reviewStagePointOf(e));
        if (g?.kind === 'draw' && tool !== 'select') {
          const mark = reviewMarkOf(tool, g.start, reviewStagePointOf(e), g.points);
          if (mark) screen.draft.addMark(mark);
        }
        end();
      },
      onPointerCancel: end,
      onWheel(e: WheelEvent<HTMLElement>) {
        if (zoom.pannable) zoom.panBy(-e.deltaX, -e.deltaY);
      },
    },
  };
}

/** The stage's own state (the draw tool, the proof ground) and its keys, wired to the screen. Answers whether `\` is held. */
function useReviewStageControls(screen: ReviewScreenValue, other: Pick<ReviewComparedVersion, 'hash'> | undefined) {
  const { search, setSearch, mode, setMode, draft, setGuides } = screen;
  const [tool, pickTool] = useState<ReviewDrawTool>('arrow');
  // An index into the draft's strokes, so one deleted under it (undo, clear) leaves it pointing past the end: read
  // through `selected`, which drops it then.
  const [picked, setSelected] = useState<number | null>(null);
  const selected = mode === 'draw' && picked !== null && picked < draft.marks.length ? picked : null;
  const setTool = (next: ReviewDrawTool) => {
    pickTool(next);
    if (next !== 'select') setSelected(null);
  };
  const deleteStroke = () => {
    if (selected !== null) setSelected(null);
    if (draft.marks.length > 0) draft.removeMark(selected ?? draft.marks.length - 1);
  };
  const compareAs = (cmp: 'wipe' | 'side') => () => setSearch(other && search.cmp !== cmp ? { vs: other.hash, cmp } : { cmp: undefined });
  const { flipped } = useReviewStageHotkeys({
    group: screen.artifact.kind === 'still' ? 'still' : 'playback',
    toggleActualSize: () => setSearch({ z: search.z === 1 ? undefined : 1 }),
    cycleGuides: () => setGuides(nextReviewGuideSet),
    toggleDraw: () => toggleReviewDraw(screen),
    compare: other ? {
      // The first flip loads the other version, and keeps it in the URL so it stays loaded.
      flip: () => search.vs === undefined && setSearch({ vs: other.hash }),
      wipe: compareAs('wipe'),
      side: compareAs('side'),
    } : null,
    draw: mode === 'draw' ? {
      setTool,
      deleteStroke,
      clearMarks: draft.clearMarks,
      back: () => (selected === null ? setMode('stage') : setSelected(null)),
    } : null,
  });
  const [proofGround] = useReviewProofGround();
  return { tool, setTool, selected, setSelected, deleteStroke, flipped, ground: reviewIsProofed(screen.artifact) ? reviewProofGroundStyles[proofGround] : null };
}

/** A frame box's place on the stage, or the whole stage before there's one. */
const frameBoxStyle = (rect: ReviewStageRect | undefined) => (rect ? styles.at(rect.left, rect.top, rect.width, rect.height) : styles.unmeasured);

/**
 * The frame, fitted and letterboxed (`Z` for 1:1, panned by drag or wheel), with the reply slices laid into it, `H`'s
 * guides and the notes' pins and strokes on it, and the version compared against flipped in (`\` held), wiped or
 * beside it. A click pins the draft; `D` draws on it.
 */
export function ReviewStage() {
  const screen = useReviewScreen();
  const { artifact, playback, search, mode, draft, guides } = screen;
  const { attachMedia } = playback;
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const { shown, other } = useReviewRenderVersions();
  const compared = search.vs === undefined ? undefined : other;
  const layer = search.cmp ?? 'flip';
  const side = compared !== undefined && layer === 'side';
  const frame = natural ?? artifact.frameSize;
  const { observe, rects, pannable, panBy } = useReviewStageZoom({ frame, panes: side ? 2 : 1, actual: search.z === 1, enlarges: artifact.kind !== 'still' });
  const { tool, setTool, selected, setSelected, deleteStroke, flipped, ground } = useReviewStageControls(screen, other);
  const { live, panning, handlers } = useReviewStagePointer(screen, tool, { pannable, panBy }, setSelected);
  // Side by side, the open render is on the right: older on the left, as the wipe's `r13 | r14` reads.
  const own = rects.at(-1);
  const sliced = useReviewSplices().laid.length > 0;
  const labels = { other: compared ? reviewVersionLabelOf(compared, compared.hash) : '', shown: `${reviewVersionLabelOf(shown, artifact.render.hash)}${sliced ? ' + slices' : ''}` };
  return (
    <Box ref={observe} {...stylex.props(styles.stage)}>
      {side && compared && (
        <Box {...stylex.props(styles.frame, frameBoxStyle(rects[0]), ground)}>
          <ReviewCompareView version={compared} layer="side" held={false} labels={labels} />
        </Box>
      )}
      <Box {...handlers} {...stylex.props(styles.frame, frameBoxStyle(own), ground, styles.pins, mode === 'draw' && tool === 'select' && styles.selecting, pannable && screen.mode !== 'draw' && styles.pannable, panning && styles.grab)}>
        {artifact.kind === 'still' ? (
          <Box component="img" src={reviewMediaUrl(artifact)} alt="" draggable={false} {...{ [REVIEW_MEDIA_ATTRIBUTE]: true }}
            onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            {...stylex.props(styles.media)} />
        ) : (
          <Box component="video" ref={attachMedia} src={reviewMediaUrl(artifact)} preload="auto" playsInline {...{ [REVIEW_MEDIA_ATTRIBUTE]: true }}
            onLoadedMetadata={(e) => setNatural({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
            {...stylex.props(styles.media, flipped && compared && !side && styles.hidden)} />
        )}
        {artifact.kind === 'video' && <ReviewSliceLayer hidden={flipped && compared !== undefined && !side} />}
        {compared && !side && <ReviewCompareView version={compared} layer={layer === 'side' ? 'flip' : layer} held={flipped} labels={labels} />}
        {guides && frame && <ReviewGuidesOverlay set={guides} frame={frame} />}
        {own && <ReviewStageMarks width={own.width} height={own.height} live={live} selected={selected} />}
        {side && compared && <ReviewVersionTag label={labels.shown} />}
      </Box>
      {mode === 'draw' && (
        <ReviewDrawStrip tool={tool} onTool={setTool} frame={own} selected={selected !== null} onDone={() => screen.setMode('stage')}
          {...(draft.marks.length > 0 && { onDelete: deleteStroke, onClear: draft.clearMarks })} />
      )}
    </Box>
  );
}
