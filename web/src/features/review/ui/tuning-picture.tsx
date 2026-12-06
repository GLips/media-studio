import { Box, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { Focus, Frame, Scan } from 'lucide-react';
import { useMemo, type ReactNode, useRef, useState, useSyncExternalStore } from 'react';
import type { ResolvedTuning, TuningKnob, TuningPoint, TuningRect, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { shadows } from '#web/shared/ui/shadows.ts';
import { colors, fonts, radius, spacing } from '#web/shared/ui/theme.stylex.ts';
import { tuningLabelAnchor, tuningPictureHits, tuningPictureRect, tuningTargetIds, tuningTargetName } from './tuning-picture-geometry.ts';
import { TuningPictureGrip } from './tuning-picture-grip.tsx';
import { TuningMotionGhost } from './tuning-motion-ghost.tsx';
import type { TuningPictureEdit } from './tuning-picture-gesture.ts';

const styles = stylex.create({
  overlay: { position: 'absolute', inset: 0, overflow: 'hidden', isolation: 'isolate', touchAction: 'none', userSelect: 'none', cursor: 'crosshair' },
  outline: {
    position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box', borderWidth: '1px', borderStyle: 'solid',
    borderColor: colors.cream, borderRadius: '1px',
  },
  picked: { borderWidth: '2px' },
  actions: { position: 'absolute', transform: 'translate(-100%, 16px)', zIndex: 2, display: 'flex', whiteSpace: 'nowrap' },
  requestLabel: { position: 'absolute', transform: 'translate(-100%, -100%)', pointerEvents: 'none', color: colors.cream, backgroundColor: colors.panel, paddingInline: spacing.gap, whiteSpace: 'nowrap' },
  requested: { borderStyle: 'dashed', borderWidth: '2px' },
  ghost: { borderStyle: 'dotted', borderColor: colors.textMuted },
  rect: (x: number, y: number, w: number, h: number) => ({ left: `${100 * x}%`, top: `${100 * y}%`, width: `${100 * w}%`, height: `${100 * h}%` }),
  point: (x: number, y: number) => ({ left: `${x * 100}%`, top: `${y * 100}%` }),
  anchor: (x: number, y: number) => ({ left: `clamp(2px, ${100 * x}%, calc(100% - 120px))`, top: `${100 * y}%` }),
  label: {
    position: 'absolute', transform: 'translateY(calc(-100% - 4px))', pointerEvents: 'none',
    display: 'flex', alignItems: 'center', gap: spacing.tight, paddingInline: spacing.gap, height: spacing.rowDense,
    borderRadius: radius.control, color: colors.ground, backgroundColor: colors.cream, 
    fontFamily: fonts.display, fontWeight: 600, whiteSpace: 'nowrap',
  },
  note: { pointerEvents: 'auto', borderInlineStartStyle: 'solid', borderInlineStartWidth: '1px', paddingInlineStart: spacing.gap },
  hoverLabel: { backgroundColor: colors.panel, color: colors.cream },
  labelBelow: { transform: 'translateY(4px)' },
  overlaps: {
    position: 'absolute', bottom: spacing.gap, left: spacing.gap, maxWidth: '95%', display: 'flex',
    alignItems: 'center', flexWrap: 'wrap', gap: spacing.tight, padding: spacing.tight, backgroundColor: colors.panel, borderRadius: radius.control,
  },
  caption: { color: colors.dim, paddingInline: spacing.tight },
  button: { borderRadius: radius.control, paddingInline: spacing.gap, minHeight: spacing.row, color: colors.cream, backgroundColor: { default: colors.raised, ':hover': colors.line } },
  keyOnly: { position: 'absolute', top: 0, left: 0, width: '1px', height: '1px', opacity: 0, pointerEvents: 'none' },
  regions: { display: 'flex', flexDirection: 'column', borderTopWidth: '1px', borderTopStyle: 'solid', borderTopColor: colors.line, paddingBlock: spacing.gap, backgroundColor: colors.panel },
  header: { margin: 0, paddingBlock: spacing.tight, paddingInline: spacing.inset, color: colors.textMuted, fontWeight: 600 },
  region: {
    display: 'flex', alignItems: 'center', gap: spacing.gap, paddingInline: spacing.inset, height: spacing.bar, textAlign: 'left',
    color: { default: colors.textMuted, ':hover': colors.cream }, backgroundColor: { default: 'transparent', ':hover': colors.raised },
    borderInlineStartWidth: '2px', borderInlineStartStyle: 'solid', borderInlineStartColor: 'transparent', 
  },
  selectedRow: { backgroundColor: colors.raised, color: colors.cream, borderInlineStartColor: colors.cream },
  count: { marginInlineStart: 'auto', color: colors.dim, fontFamily: fonts.mono, },
});

type PictureResolution = Pick<ResolvedTuning<never>, 'region' | 'grips' | 'moveGrip' | 'propertyTracks'>;
type PictureMap = { resolved: PictureResolution; knobs: readonly TuningKnob[]; frame: number; target: string | null; names?: Readonly<Record<string, string>> };
type PictureOverlay = PictureMap & TuningPictureEdit & {
  values: TuningValues; selectedProperty?: string | null; onTarget: (id: string, point: TuningPoint) => void; onNote: (point: TuningPoint) => void;
  onPan?(dx: number, dy: number): void; editable?: boolean; suspended?: boolean; sourceSize: { width: number; height: number };
  onNoteHere: () => void;
  baseline?: PictureResolution & Pick<ResolvedTuning<never>, 'fps' | 'frames'>; stride?: { id: string; actions: ReactNode }; requested?: string;
  /** A cached plate keeps the hit region at its captured values while its inverse starts on Current. */
  editResolution?: PictureResolution;
};
const inRect = (r: TuningRect) => styles.rect(r.x, r.y, r.width, r.height);

function sameRect(a: TuningRect | null, b: TuningRect | null) {
  return a === b || !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** React can commit a DOM-bound frame after its overlay. Observe the painted element's transform and its ancestors. */
function pictureRectReader(root: HTMLDivElement | null, active: string | null, resolved: PictureResolution, frame: number) {
  let cached: TuningRect | null = null;
  return () => {
    const next = active ? tuningPictureRect(root, resolved, active, frame) : null;
    if (!sameRect(next, cached)) cached = next;
    return cached;
  };
}

function usePictureRect(root: HTMLDivElement | null, active: string | null, resolved: PictureResolution, frame: number) {
  const read = useMemo(() => pictureRectReader(root, active, resolved, frame), [root, active, resolved, frame]);
  const subscribe = useMemo(() => (update: () => void) => {
    const parent = root?.parentElement;
    if (!parent || !active) return () => {};
    const changes = new MutationObserver(records => {
      if (records.some(r => !root.contains(r.target))) update();
    });
    changes.observe(parent, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
    const resize = new ResizeObserver(update);
    resize.observe(parent);
    return () => { changes.disconnect(); resize.disconnect(); };
  }, [root, active]);
  return useSyncExternalStore(subscribe, read, read);
}

/** Mount on the positioned media box, below note pins. The canvas transform then applies equally to grips, hits and picture. */
export function TuningPictureOverlay(props: PictureOverlay) {
  const { frame, target, resolved, names, knobs, onTarget, suspended } = props;
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [overlap, setOverlap] = useState<{ ids: string[]; point: TuningPoint } | null>(null);
  const [nearby, setNearby] = useState<readonly string[]>([]);
  const press = useRef<{ x: number; y: number; panned: boolean } | null>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const ids = useMemo(() => tuningTargetIds(knobs), [knobs]);
  const underPointer = root && cursor ? tuningPictureHits(root, ids, resolved, frame, cursor.x, cursor.y).hits[0] : null;
  const active = focused ?? underPointer ?? target;
  const shown = usePictureRect(root, suspended ? null : active, resolved, frame);
  if (suspended) return null;
  const label = shown ? tuningLabelAnchor(shown, root, !!props.onPan) : null;
  const ghost = target && props.baseline?.region(target, frame);
  const projected = props.editable === false || !knobs.length ? [] : (props.editResolution ?? resolved).grips(frame);
  const grips = projected.filter(g => knobs.some(k => k.id === g.knob)).toSorted(
    (a,b) => Number(a.knob === props.selectedProperty) - Number(b.knob === props.selectedProperty));
  const requested = target && props.requested && props.editResolution?.region(target, frame);
  return (
    <Box ref={setRoot} aria-label="Picture targets" {...stylex.props(styles.overlay)}
      onPointerDownCapture={e => {
        setCursor(null); setFocused(null);
        const mark = e.target instanceof Element && e.target.closest('[data-tuning-grip]');
        const box = root?.getBoundingClientRect();
        if (!box || !mark) { setNearby([]); return; }
        const hits = grips.filter(g => Math.abs(box.left+box.width*g.at.x-e.clientX) <= 13 &&
          Math.abs(box.top+box.height*g.at.y-e.clientY) <= 13);
        setNearby(hits.length > 1 ? hits.map(g => g.knob) : []);
      }}
      onPointerDown={e => {
        if (e.button !== 0 || e.target !== e.currentTarget) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        press.current = { x: e.clientX, y: e.clientY, panned: false };
      }}
      onPointerMove={e => {
        const g = press.current;
        if (!g) {
          setCursor({ x: e.clientX, y: e.clientY });
        } else if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 3 || g.panned) {
          props.onPan?.(e.clientX - g.x, e.clientY - g.y);
          press.current = { x: e.clientX, y: e.clientY, panned: true };
          setCursor(null);
        }
      }}
      onPointerLeave={() => setCursor(null)}
      onPointerCancel={() => { press.current = null; }}
      onLostPointerCapture={() => { press.current = null; }}
      onPointerUp={e => {
        const g = press.current;
        if (!g) return;
        e.stopPropagation();
        press.current = null;
        if (g.panned) return;
        const { hits, point } = tuningPictureHits(e.currentTarget, ids, resolved, frame, e.clientX, e.clientY);
        setOverlap(hits.length > 1 ? { ids: hits, point } : null);
        if (hits[0]) { setCursor(null); onTarget(hits[0], point); } else { setCursor(null); props.onNote(point); }
      }}>
      {ids.map(id => <UnstyledButton key={id} aria-label={`Select ${tuningTargetName(id, names)}`} {...stylex.props(styles.keyOnly)}
        onFocus={() => setFocused(id)} onBlur={() => setFocused(null)} onClick={() => {
          const r = tuningPictureRect(root, resolved, id, frame);
          if (r) onTarget(id, { x: Math.max(0, Math.min(1, r.x + r.width / 2)), y: Math.max(0, Math.min(1, r.y + r.height / 2)) });
        }} tabIndex={tuningPictureRect(root, resolved, id, frame) ? 0 : -1} />)}
      {ghost && shown && active === target && !sameRect(ghost, shown) && <Box {...stylex.props(styles.outline, styles.ghost, inRect(ghost))} />}
      {props.baseline && <TuningMotionGhost before={props.baseline} now={projected} frame={frame} selected={props.selectedProperty} />}
      {active && shown && label && <>
        <Box {...stylex.props(styles.outline, active === target && styles.picked, inRect(shown), shadows.groundRing)} />
        <Box fz="sm" {...stylex.props(styles.label, active !== target && styles.hoverLabel, shadows.groundRing, styles.anchor(label.x, label.y), label.below && styles.labelBelow)}>
          <Scan size={12} />{grips.find(g => g.target === active)?.label ?? tuningTargetName(active, names)}
          {active === target && <UnstyledButton {...stylex.props(styles.note)} onClick={props.onNoteHere}>Note here</UnstyledButton>}
        </Box>
      </>}
      {requested && <>
        <Box {...stylex.props(styles.outline, styles.requested, inRect(requested))}/>
        <Text component="span" size="xs" {...stylex.props(styles.requestLabel, styles.point(
          Math.max(.2, Math.min(.99, requested.x + requested.width)), Math.max(.08, Math.min(.93, requested.y + requested.height / 2 - .03))
        ))}>Requested {props.requested}</Text>
      </>}
      {grips.map(grip => {
        const knob = knobs.find(k => k.id === grip.knob);
        const track = (props.editResolution ?? resolved).propertyTracks?.find(p => p.id === grip.knob);
        const guide = grip.knob === props.selectedProperty ? track?.guide?.(frame) : undefined;
        const rect = (props.editResolution ?? resolved).region(grip.target, frame);
        const edgeHeight = grip.axis === 'x' && rect && Math.abs(grip.at.y - rect.y - rect.height / 2) < 0.001 &&
          Math.min(Math.abs(grip.at.x - rect.x), Math.abs(grip.at.x - rect.x - rect.width)) < 0.001 ? rect.height : undefined;
        return knob && <TuningPictureGrip edgeHeight={edgeHeight} key={grip.knob + grip.target} {...props} resolved={props.editResolution ?? resolved} grip={guide ? {...grip, guide} : grip} knob={knob}
          sample={track?.sample(frame)}
          verb={grip.label ?? (knob.unit === '×' ? 'Drag to resize' : `Drag to adjust ${knob.label}`)}
          onBegin={id => { onTarget(grip.target, grip.at); props.onBegin(id); }} />;
      })}
      {grips.filter(g => g.target === target && g.knob === props.stride?.id).map(g => <Box key={g.knob}
        {...stylex.props(styles.actions, styles.anchor(Math.max(.22, g.at.x), Math.min(.9, g.at.y)))}>{props.stride?.actions}</Box>)}
      {nearby.length > 1 && <Box aria-label="Choose overlapping handle" {...stylex.props(styles.overlaps)}>
        {grips.filter(g => nearby.includes(g.knob)).map(g => <UnstyledButton key={g.knob} fz="xs"
          aria-pressed={g.knob === props.selectedProperty} {...stylex.props(styles.button)}
          onClick={() => {props.onSelectGrip?.(g); setNearby([]);}}>{g.label ?? g.knob}</UnstyledButton>)}
      </Box>}
      {!nearby.length && overlap && target && overlap.ids.includes(target) && <Box {...stylex.props(styles.overlaps)}>
        <Text component="span" {...stylex.props(styles.caption)}>Also here</Text>
        {overlap.ids.filter(id => id !== target).map(id => <UnstyledButton fz="sm" key={id} {...stylex.props(styles.button)}
          onClick={() => { setCursor(null); onTarget(id, overlap.point); }}>
          {tuningTargetName(id, names)}
        </UnstyledButton>)}
      </Box>}
    </Box>
  );
}

/** Still regions read across each row of the composition, with the whole picture available as a note target. */
export function TuningPictureRegions({ resolved, knobs, frame, target, names, onTarget }: PictureMap & { onTarget: (id: string | null) => void }) {
  const regions = tuningTargetIds(knobs).flatMap(id => {
    const rect = resolved.region(id, frame);
    return rect ? [{ id, rect }] : [];
  }).toSorted((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  return <Box component="section" aria-label="In this picture" {...stylex.props(styles.regions)}>
    <Text component="h3" {...stylex.props(styles.header)}>In this picture</Text>
    {regions.map(({ id }) => {
      const count = knobs.filter(k => k.placements.some(p => p.target === id)).length;
      return <UnstyledButton fz="sm" key={id} aria-pressed={target === id} onClick={() => onTarget(id)} {...stylex.props(styles.region, target === id && styles.selectedRow)}>
        <Focus size={14} />{tuningTargetName(id, names)}<Box component="span" fz="xs" {...stylex.props(styles.count)}>{count} {count === 1 ? 'control' : 'controls'}</Box>
      </UnstyledButton>;
    })}
    <UnstyledButton fz="sm" aria-pressed={target === null} onClick={() => onTarget(null)} {...stylex.props(styles.region, target === null && styles.selectedRow)}>
      <Frame size={14} />Whole picture
    </UnstyledButton>
  </Box>;
}
