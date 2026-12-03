import { Box, Group, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import * as stylex from '@stylexjs/stylex';
import { Bot, Check, CornerUpLeft, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { reviewSceneAtFrame, type ReviewScene } from '#lib/output/review/models/review-context.ts';
import { formatReviewPlanNoteWhere } from '#lib/output/review/models/review-plan.ts';
import { type PlacedReviewThread, type ReviewRefusedSlice, type ReviewSplices, reviewCueNameOf, reviewThreadFrameOf } from '#lib/output/review/models/review-placement.ts';
import { formatReviewClock } from '#lib/output/review/models/review-timeline-geometry.ts';
import {
  REVIEW_THREAD_TONES, reviewThreadTone, type ReviewEntry, type ReviewThread, type ReviewThreadKind, type ReviewThreadTone,
} from '#lib/output/review/models/review-threads.ts';
import { IconButton } from '#web/shared/ui/icon-button.tsx';
import { Readout } from '#web/shared/ui/readout.tsx';
import { Textarea } from '#web/shared/ui/textarea.tsx';
import { colors, fonts, radius, spacing } from '#web/shared/ui/theme.stylex.ts';
import { ReviewThreadBody } from './review-thread-body.tsx';
import { ReviewThreadKindIcon } from './review-thread-kind.tsx';
import { REVIEW_THREAD_WORKING_WORD, ReviewThreadWorkingSpinner, useReviewThreadWorking } from './review-thread-working.tsx';
import { useReviewThreadScope } from './review-thread-scope.tsx';
import type { ReviewComparedVersion } from './use-review-render-versions.ts';
import type { ReviewThreadActions, ReviewThreadInline } from './use-review-thread-panel.ts';

const flashIn = stylex.keyframes({ from: { backgroundColor: colors.flash }, to: { backgroundColor: 'transparent' } });

const styles = stylex.create({
  row: {
    position: 'relative', paddingBlock: spacing.gap, paddingInlineStart: spacing.inset, paddingInlineEnd: spacing.gap,
    cursor: 'pointer', backgroundColor: { default: 'transparent', ':hover': colors.raised },
    borderLeftWidth: '2px', borderLeftStyle: 'solid', borderLeftColor: 'transparent',
    outlineColor: colors.cream, outlineStyle: 'solid', outlineWidth: { default: 0, ':focus-visible': '1px' }, outlineOffset: '-1px',
  },
  current: { borderLeftColor: colors.cream },
  asksEdge: { borderLeftColor: colors.caution },
  selected: { outlineWidth: '2px', outlineOffset: '-2px' },
  flash: { animationName: flashIn, animationDuration: '1s', animationTimingFunction: 'ease-out' },
  head: { height: spacing.rowDense, minWidth: 0 },
  glyph: { width: spacing.inset, flexShrink: 0, textAlign: 'center' },
  // The spinner takes the glyph's place without moving the line.
  glyphBox: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center' },
  // Dim, like the rest of the label line: the request under it is what reads first.
  kind: { display: 'inline-flex', alignItems: 'center', gap: spacing.hairline, flexShrink: 0, color: colors.dim },
  earlier: { color: colors.dim, paddingInlineStart: spacing.inset },
  workingLine: { display: 'flex', alignItems: 'center', gap: spacing.hairline, marginTop: spacing.tight, color: colors.accent },
  open: { color: colors.accent },
  addressed: { color: colors.pass },
  asks: { color: colors.caution },
  resolved: { color: colors.dim },
  keep: { color: colors.cream },
  scene: { color: colors.dim, whiteSpace: 'nowrap', overflow: 'hidden', minWidth: 0 },
  // The number closes the line, dim: it's for quoting a note, not for reading it.
  number: { marginInlineStart: 'auto', flexShrink: 0 },
  actions: { flexShrink: 0 },
  body: { paddingInlineStart: spacing.inset },
  // A gap after the label line; the replies stand a step further in, under a quiet rule, so the request reads apart
  // from both.
  words: { paddingTop: spacing.tight },
  replies: {
    marginInlineStart: spacing.inset, marginTop: spacing.gap, paddingTop: spacing.gap, paddingInlineStart: spacing.inset,
    borderTopWidth: '1px', borderTopStyle: 'solid', borderTopColor: colors.line,
  },
  author: { color: colors.cream, width: spacing.inset, flexShrink: 0 },
  reply: { minWidth: 0, flex: 1 },
  commit: {
    fontFamily: fonts.mono, color: colors.dim,
    paddingInline: spacing.hairline, borderRadius: radius.control, backgroundColor: { default: 'transparent', ':hover': colors.raised },
  },
  // Dim like the commit beside it: what's on the link is where it goes, not a state.
  slice: {
    fontFamily: fonts.mono, color: { default: colors.dim, ':hover': colors.cream }, textDecoration: 'none', whiteSpace: 'nowrap',
    paddingInline: spacing.hairline, borderRadius: radius.control, backgroundColor: { default: 'transparent', ':hover': colors.raised },
  },
  other: {
    paddingInlineStart: spacing.gap, borderLeftWidth: '2px', borderLeftStyle: 'solid', borderLeftColor: colors.caution,
  },
  field: {
    marginTop: spacing.tight, paddingInline: spacing.gap, paddingBlock: spacing.tight, borderRadius: radius.control,
    borderWidth: '1px', borderStyle: 'solid', borderColor: colors.cobalt, backgroundColor: colors.ground,
  },
});

type ReviewThreadGlyph = { glyph: string; style: ReviewThreadTone; word: string };

/** The row's one mark of state: its tone's glyph and colour, and the word for its tooltip. */
function reviewThreadGlyphOf(thread: ReviewThread): ReviewThreadGlyph {
  const tone = reviewThreadTone(thread);
  return { ...REVIEW_THREAD_TONES[tone], style: tone };
}

/** What a reply did, as the thread's own mark would show it: a reopen is open again. */
const REPLY_GLYPHS: Readonly<Record<NonNullable<ReviewEntry['transition']> | 'asks', ReviewThreadGlyph>> = {
  addressed: { ...REVIEW_THREAD_TONES.addressed, style: 'addressed' },
  resolved: { ...REVIEW_THREAD_TONES.resolved, style: 'resolved' },
  reopened: { glyph: REVIEW_THREAD_TONES.open.glyph, style: 'open', word: 'reopened' },
  asks: { ...REVIEW_THREAD_TONES.asks, style: 'asks' },
};

/** A note's kind as its head says it, in plain words beside its icon. */
const REVIEW_THREAD_KIND_WORDS: Readonly<Record<ReviewThreadKind, string>> = { fix: 'Fix', question: 'Question', keep: 'Keep' };

/**
 * `0:04.12`, `0:07.00–0:08.10`, or for a note off the timeline what it's on. A decision's note says nothing: its
 * thread is already the candidate's.
 */
function reviewThreadWhereOf(thread: PlacedReviewThread, place: ReviewThreadRowPlace): string | null {
  const { placement, anchor } = thread;
  if (anchor.on === 'plan') return formatReviewPlanNoteWhere(anchor, { short: true });
  if ('frame' in placement && place) return `${formatReviewClock(placement.frame / place.fps)}${placement.end !== undefined && placement.end !== placement.frame ? `–${formatReviewClock(placement.end / place.fps)}` : ''}`;
  if (anchor.on === 'decision') return anchor.at === undefined ? null : formatReviewClock(anchor.at);
  return anchor.on === 'still' ? (anchor.cell ?? null) : null;
}

/**
 * `r11` for a note written on a kept version of this path, `slice` on a reply slice over this cut, and another path's
 * render (the animatic) by its hash.
 */
function reviewCarriedRenderNameOf(carried: { hash: string }, place: NonNullable<ReviewThreadRowPlace>): string {
  const version = place.versions.find((v) => v.hash === carried.hash);
  if (version) return `r${version.r}`;
  return place.splices.laid.some((s) => s.hash === carried.hash) ? 'slice' : carried.hash.slice(0, 7);
}

export type ReviewThreadRowLook = {
  current: boolean;
  selected: boolean;
  flashing: boolean;
  /** The note in focus (`?note=`): every reply shown, the body unclamped. */
  expanded: boolean;
  inline: ReviewThreadInline | null;
};

/** The open file the row is placed on: null on a decision, whose notes are on no file. */
export type ReviewThreadRowPlace = {
  project: string;
  fps: number;
  renderHash: string;
  scenes: readonly ReviewScene[];
  versions: readonly ReviewComparedVersion[];
  /** The reply slices on the cut: a reply whose slice won't splice links to it, to be played alone. */
  splices: ReviewSplices;
} | null;

/**
 * `▶ slice` on a reply whose slice can't be laid into the cut, opening it alone; why it can't is its title. A slice
 * that's laid in needs no link: it's on the stage.
 */
function ReviewRefusedSliceLink({ project, slice }: { readonly project: string; readonly slice: ReviewRefusedSlice }) {
  return (
    <Link to="/projects/$project/artifacts/$" params={{ project, _splat: slice.path }} search={{ r: slice.hash }}
      title={`won't splice: ${slice.refusal}`} onClick={(event) => event.stopPropagation()} {...stylex.props(styles.slice)}>
      <Text component="span" size="xs" inherit>▶ slice</Text>
    </Link>
  );
}

type ReviewThreadRowProps = {
  readonly thread: PlacedReviewThread;
  readonly look: ReviewThreadRowLook;
  readonly actions: ReviewThreadActions;
  readonly place: ReviewThreadRowPlace;
};

/**
 * One note: its state glyph, kind (a fix by its icon alone), number, time and scene, then its words and replies: the
 * last at rest with a count of the rest, all in focus. A carried note shows the render it was written on, dim. Its
 * actions show on hover; the open note keeps Reply and Resolve at rest.
 */
export function ReviewThreadRow({ thread, look, actions, place }: ReviewThreadRowProps) {
  const [hot, setHot] = useState(false);
  const [field, setField] = useState<{ key: string | null; text: string }>({ key: null, text: '' });
  const rowRef = useRef<HTMLDivElement>(null);
  const { noteAside: NoteAside } = useReviewThreadScope();
  const [note, ...replies] = thread.entries;
  const { glyph, style, word } = reviewThreadGlyphOf(thread);
  const working = useReviewThreadWorking(thread);
  const frame = reviewThreadFrameOf(thread);
  const scene = frame === undefined || !place ? undefined : reviewSceneAtFrame(place.scenes, frame);
  // On a file's thread, a note on the whole project says so where a time would be.
  const where = place && thread.anchor.on === 'project' ? 'whole project' : reviewThreadWhereOf(thread, place);
  // A moment reads in the transport's mono figures; a place in words.
  const timed = 'frame' in thread.placement || thread.anchor.on === 'decision';
  const writtenOn = thread.anchor.on === 'video' || thread.anchor.on === 'still' ? thread.anchor.writtenOn : undefined;
  const carried = writtenOn && place && writtenOn.hash !== place.renderHash ? writtenOn : undefined;
  const carriedName = carried && place && reviewCarriedRenderNameOf(carried, place);
  const said = replies.filter((r) => r.text.trim());
  const shown = look.expanded ? said : said.slice(-1);
  const inline = look.inline?.id === thread.id ? look.inline : null;
  // Hovered, focused or picked for a batch, every action; the open note or the playhead's at rest, Reply and Resolve.
  const allActions = hot || look.selected;
  // The field's text belongs to its field: reopening the same one finds it as left, opening another starts afresh,
  // an edit from the note's words.
  const fieldKey = inline && `${inline.mode}:${inline.conflict?.version ?? ''}`;
  const freshText = inline?.mode === 'edit' && !inline.conflict ? note.text : '';
  const fieldText = field.key === fieldKey ? field.text : freshText;
  const submit = () => {
    if (!inline || !fieldText.trim()) return;
    if (inline.mode === 'reply') {
      actions.sendReply(thread.id, fieldText);
      setField({ key: null, text: '' });
      return;
    }
    void actions.saveEdit(thread, fieldText).then((saved) => saved && setField({ key: null, text: '' }));
  };
  // Escape closes the field and keeps its words for the next `R`; focus goes back to the row, so the keys go on.
  const leave = () => {
    actions.endInline();
    rowRef.current?.focus();
  };

  return (
    <Box
      ref={rowRef}
      role="listitem"
      tabIndex={0}
      data-thread-id={thread.id}
      aria-current={look.current || undefined}
      onClick={(event) => (event.shiftKey ? actions.toggleSelected(thread.id) : actions.open(thread))}
      onMouseEnter={() => setHot(true)}
      onMouseLeave={() => setHot(false)}
      onFocus={() => setHot(true)}
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setHot(false)}
      {...stylex.props(
        styles.row, style === 'asks' && styles.asksEdge,
        look.current && styles.current, look.selected && styles.selected, look.flashing && styles.flash,
      )}
    >
      <Group gap="tight" wrap="nowrap" {...stylex.props(styles.head)}>
        <Tooltip label={working ? `${word} · ${REVIEW_THREAD_WORKING_WORD.toLowerCase()}` : word} openDelay={400} withinPortal>
          <Text component="span" size="sm" {...stylex.props(styles.glyph, styles.glyphBox, styles[style])}>{working ? <ReviewThreadWorkingSpinner /> : glyph}</Text>
        </Tooltip>
        <Text component="span" size="sm" {...stylex.props(styles.kind)}>
          <ReviewThreadKindIcon kind={thread.kind} />
          {REVIEW_THREAD_KIND_WORDS[thread.kind]}
        </Text>
        {where && <Text component="span" size="sm" {...stylex.props(styles.scene)}>·</Text>}
        {where && (timed ? <Readout>{where}</Readout> : <Text component="span" size="sm" {...stylex.props(styles.scene)}>{where}</Text>)}
        {scene && <Text component="span" size="sm" {...stylex.props(styles.scene)}>· {scene.id}</Text>}
        {thread.anchor.on === 'video' && thread.anchor.cue && <Text component="span" size="sm" {...stylex.props(styles.scene)}>♪ {reviewCueNameOf(thread.anchor.cue)}</Text>}
        {carried && (
          <Tooltip label={`written on ${carried.path}`} openDelay={400} withinPortal>
            <Readout>{carriedName}</Readout>
          </Tooltip>
        )}
        <Box component="span" {...stylex.props(styles.number)}><Readout>#{thread.id}</Readout></Box>
        {(allActions || look.current || look.expanded) && (
          <Group gap={0} wrap="nowrap" {...stylex.props(styles.actions)} onClick={(event) => event.stopPropagation()}>
            <IconButton name="Reply" onClick={() => actions.startInline(thread.id, 'reply')}><CornerUpLeft size={14} /></IconButton>
            {thread.state === 'resolved' || <IconButton name="Resolve" onClick={() => actions.resolve([thread.id])}><Check size={14} /></IconButton>}
            {allActions && (thread.state === 'addressed' || thread.state === 'resolved') && (
              <IconButton name="Reopen" onClick={() => actions.reopen([thread.id])}><RotateCcw size={14} /></IconButton>
            )}
            {allActions && note.author === 'reviewer' && <IconButton name="Edit" onClick={() => actions.startInline(thread.id, 'edit')}><Pencil size={14} /></IconButton>}
            {allActions && <IconButton name="Delete" onClick={() => actions.remove([thread.id])}><Trash2 size={14} /></IconButton>}
          </Group>
        )}
      </Group>
      {inline?.mode === 'edit' || (
        <Box {...stylex.props(styles.body, styles.words)}>
          <ReviewThreadBody text={note.text} dim={thread.state === 'resolved'} clamp={!look.expanded} />
        </Box>
      )}
      {NoteAside && <NoteAside thread={thread} />}
      {shown.length > 0 && (
        <Stack gap="tight" {...stylex.props(styles.replies)}>
          {said.length > shown.length && (
            <Text component="span" size="xs" {...stylex.props(styles.earlier)}>
              {said.length - shown.length} earlier {said.length - shown.length === 1 ? 'reply' : 'replies'}
            </Text>
          )}
          {shown.map((reply) => {
            const did = reply.asks ? REPLY_GLYPHS.asks : reply.transition && REPLY_GLYPHS[reply.transition];
            const refused = reply.render && place?.splices.refused.find((s) => s.hash === reply.render?.hash);
            return (
              <Group key={`${reply.author}:${reply.at}`} gap="tight" wrap="nowrap" align="flex-start">
                <Text component="span" size="sm" {...stylex.props(styles.author)}>{reply.author === 'agent' && <Bot size={12} />}</Text>
                {did && (
                  <Tooltip label={did.word} openDelay={400} withinPortal>
                    <Text component="span" size="sm" {...stylex.props(styles[did.style])}>{did.glyph}</Text>
                  </Tooltip>
                )}
                <Box {...stylex.props(styles.reply)}>
                  <ReviewThreadBody text={reply.text} clamp={!look.expanded} />
                </Box>
                {refused && place && <ReviewRefusedSliceLink project={place.project} slice={refused} />}
                {reply.commit && (
                  <Tooltip label="Copy commit" openDelay={400} withinPortal>
                    <UnstyledButton
                      aria-label="Copy commit"
                      onClick={(event) => {
                        event.stopPropagation();
                        void navigator.clipboard.writeText(reply.commit?.workspace ?? reply.commit?.engine ?? '');
                      }}
                      {...stylex.props(styles.commit)}
                    >
                      <Text component="span" size="xs" inherit>{(reply.commit.workspace ?? reply.commit.engine).slice(0, 7)}</Text>
                    </UnstyledButton>
                  </Tooltip>
                )}
              </Group>
            );
          })}
        </Stack>
      )}
      {working && (
        <Text component="span" size="xs" {...stylex.props(styles.body, styles.workingLine)}>
          <ReviewThreadWorkingSpinner size={10} /> {REVIEW_THREAD_WORKING_WORD}
        </Text>
      )}
      {inline && (
        <Box onClick={(event) => event.stopPropagation()} {...stylex.props(styles.body)}>
          {inline.conflict && (
            <Tooltip label="saved meanwhile elsewhere" openDelay={400} withinPortal>
              <Box {...stylex.props(styles.other)}><ReviewThreadBody text={inline.conflict.text} dim /></Box>
            </Tooltip>
          )}
          <Box {...stylex.props(styles.field)}>
            <Textarea
              aria-label={inline.mode === 'reply' ? 'Reply' : 'Edit'}
              autoFocus
              autosize
              minRows={1}
              maxRows={8}
              variant="unstyled"
              size="md"
              value={fieldText}
              onChange={(event) => setField({ key: fieldKey, text: event.currentTarget.value })}
              onEnter={submit}
              onEscape={leave}
            />
          </Box>
        </Box>
      )}
    </Box>
  );
}
