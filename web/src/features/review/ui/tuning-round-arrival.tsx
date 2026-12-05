import { ActionIcon, Box, Button, Group, Paper, Select, Stack, Text } from '@mantine/core';
import { ArrowLeftRight, History, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, spacing } from '#web/shared/ui/theme.stylex.ts';
import { projectFileUrl } from '#web/shared/media-urls.ts';
import type { TuningCarryIssue, TuningKnob, TuningRoundKey } from '#lib/platform/tuning/models/tuning.ts';
import { reviewTuningTopic } from '#lib/output/review/models/review-tuning.ts';
import type { ReviewFile } from '#lib/output/review/models/review-threads.ts';
import { tuningTime } from './tuning-time.ts';
import { carryIssueText, roundControls, subjectRoundHistory, type ControlChange } from '#lib/output/review/models/review-tuning-arrival.ts';

const s = stylex.create({
  card: {
    maxHeight: '25dvh',
    overflowY: 'auto',
    backgroundColor: colors.panel,
    color: colors.cream,
  },
  dialog: {
    position: 'fixed',
    inset: 0,
    margin: 0,
    padding: 0,
    width: '100vw',
    height: '100dvh',
    maxWidth: 'none',
    maxHeight: 'none',
    overflow: 'hidden',
    borderWidth: 0,
    backgroundColor: colors.screen,
    color: colors.cream,
  },
  legend: {
    position: 'absolute',
    insetBlockStart: spacing.gap,
    insetInlineStart: spacing.inset,
    zIndex: 4,
    padding: spacing.gap,
    backgroundColor: colors.panel,
    borderRadius: spacing.tight,
  },
  plate: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', backgroundColor: colors.screen, zIndex: 3 },
});
type Baked = Extract<ControlChange, { kind: 'baked' }>;
function arrivalStorageKey(round: TuningRoundKey) {
  return 'tuning-arrival/' + JSON.stringify(round);
}

/** An explicit frame in the URL wins. A return without one opens at the agent's proof cue. */
export function roundArrivalFrame(file: ReviewFile, round: TuningRoundKey) {
  const record = file.decisions.findLast((d) => d.topic === reviewTuningTopic(round) && d.tuning?.current.round.epoch === round.epoch);
  return record?.tuning?.arrival?.changes.find((c): c is Baked => c.kind === 'baked')?.proof.source.frame;
}
type Props = {
  file: ReviewFile;
  round: TuningRoundKey;
  fps: number;
  carryIssues?: readonly TuningCarryIssue[];
  knobs: readonly TuningKnob[];
  openPin: (id: string) => void;
  selectControl: (id: string) => void;
};

/** Lives beside the timeline. Both flip plates are immutable images submitted with this receipt. */
export function TuningRoundArrival({ file, round, knobs, fps, carryIssues, openPin, selectControl }: Props) {
  const history = useMemo(() => subjectRoundHistory(file, round, roundControls(knobs), carryIssues), [file, round, knobs, carryIssues]);
  const latest = history.length - 1;
  const key = arrivalStorageKey(round);
  const [mode, show] = useState<'arrival' | 'closed' | 'history'>(() => (localStorage.getItem(key) ? 'closed' : 'arrival'));
  const [index, choose] = useState<number>();
  const [bake, compare] = useState<Baked>();
  const active = mode === 'history' ? (index ?? latest) : latest;
  const entry = history[active];
  const inspected = mode === 'history' && file.decisions.find((d) => d.id === entry?.id)?.tuning;
  const arrival = entry?.arrival;
  const changes = arrival?.changes ?? [];
  const primary = changes.filter(c => c.kind !== 'retained' && c.kind !== 'unverified');
  const issues = arrival?.issues ?? [];
  const hasPins = !!arrival && file.threads.some(t => t.state !== 'resolved' && t.anchor.tuningDecision === arrival.from);
  const hasNews = !!(primary.length || issues.length || hasPins);
  useEffect(() => {
    if (hasNews && mode === 'arrival') localStorage.setItem(key, 'seen');
  }, [key, hasNews, mode]);
  if (latest < 1) return null;
  const pins = file.threads.filter(
    (t) =>
      t.state !== 'resolved' &&
      t.anchor.tuning &&
      (t.anchor.tuningDecision === arrival?.from || (mode === 'history' && t.anchor.tuningDecision === entry.id)),
  );
  const close = () => {
    compare(undefined);
    show('closed');
  };
  const historyButton = (
    <Button
      size="compact-xs"
      variant="subtle"
      leftSection={<History size={14} />}
      onClick={() => {
        compare(undefined);
        choose(latest);
        show('history');
      }}
    >
      Round history
    </Button>
  );
  if (mode === 'closed' || (mode === 'arrival' && !hasNews)) return historyButton;
  function select(c: ControlChange) {
    if (c.kind === 'baked') compare(c);
    else {
      close();
      selectControl(c.id);
    }
  }
  function changeLabel(change: ControlChange) {
    if (change.kind === 'baked') {
      const shift = change.deltaFrames;
      const time = shift && entry.epoch === round.epoch
        ? ` · ${tuningTime(Math.abs(shift), fps)} ${shift < 0 ? 'earlier' : 'later'}` : '';
      const setting = shift === undefined && change.value !== undefined && typeof change.value !== 'object'
        && !['f', 'frames'].includes(change.unit ?? '') ? ` · ${change.value}${change.unit ?? ''}` : '';
      return `${change.label}${time || ''}${setting} · in the new version`;
    }
    const status = { added: 'new', changed: 'review again', retained: 'still adjustable', retired: 'retired',
      removed: 'removed this round', unverified: 'review again' };
    return `${change.label} · ${status[change.kind]}`;
  }
  const visible = mode === 'history' ? changes : primary;
  const shot = changes.find((c): c is Baked => c.kind === 'baked')?.proof.cue;
  const title = mode === 'history' ? 'Round history' : [shot, `Round ${active + 1}`].filter(Boolean).join(' · ');
  return (
    <>
      {bake && <BakeComparison project={round.project} bake={bake} back={() => compare(undefined)} />}
      <Paper component="section" aria-label="Round changes" p="gap" withBorder {...stylex.props(s.card)}>
        <Group justify="space-between" gap="gap" wrap="nowrap">
          <Text size="xs" fw={700}>
            {title}
          </Text>
          <Group gap="tight">
            {mode === 'arrival' && historyButton}
            <ActionIcon size="sm" variant="subtle" aria-label="Dismiss round changes" onClick={close}>
              <X size={14} />
            </ActionIcon>
          </Group>
        </Group>
        <Stack gap="tight">
          {mode === 'history' && (
            <Select
              aria-label="Choose round"
              allowDeselect={false}
              value={String(active)}
              data={history.map((h, i) => ({ value: String(i), label: `Round ${i + 1} · ${h.signed ? 'signed' : 'unsigned'}` }))}
              onChange={(v) => choose(Number(v))}
            />
          )}
          {inspected && (
            <Text size="xs" c="dimmed">
              {inspected.differences.map((d) => `${d.label}${typeof d.after === 'object' || ['frames', 'f'].includes(d.unit ?? '') ? '' : ` ${d.after}${d.unit ?? ''}`}`).join(' · ') || 'Source defaults'}
            </Text>
          )}
          <Group gap="gap">
            {visible.map((c) =>
              c.kind === 'baked' || (active === latest && ['added', 'changed', 'retained'].includes(c.kind)) ? (
                <Button
                  key={c.id}
                  size="compact-xs"
                  variant={c.kind === 'baked' ? 'default' : 'subtle'}
                  leftSection={c.kind === 'baked' ? <ArrowLeftRight size={13} /> : undefined}
                  onClick={() => select(c)}
                >
                  {changeLabel(c)}
                </Button>
              ) : (
                <Text key={c.id} size="xs" c="dimmed">
                  {changeLabel(c)}
                </Text>
              ),
            )}
          </Group>
          {issues.map(issue => <Text size="xs" key={JSON.stringify([issue.takeKey, issue.id])}>{carryIssueText(issue)}</Text>)}
          {pins.map((t) => (
            <Button key={t.id} size="compact-xs" variant="subtle" justify="start" onClick={() => openPin(t.id)}>
              Open pin · {t.entries[0].text}
            </Button>
          ))}
        </Stack>
      </Paper>
    </>
  );
}

function BakeComparison({ project, bake, back }: { project: string; bake: Baked; back: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [side, flip] = useState<'previous' | 'source'>('previous');
  const plate = bake.proof[side];
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return (
    <dialog ref={dialog} aria-label="Bake comparison" onCancel={back} onKeyDown={(event) => event.stopPropagation()} {...stylex.props(s.dialog)}>
      <Box component="img" src={projectFileUrl(project, plate.image)}
        alt={side === 'previous' ? 'Previous draft' : 'New version'} {...stylex.props(s.plate)} />
      <Group gap="gap" {...stylex.props(s.legend)}>
        <Text size="xs" c="dimmed">
          {bake.proof.cue}
        </Text>
        <Text size="sm" fw={600}>
          {side === 'previous' ? 'Previous draft' : 'New version'}
        </Text>
        <Button size="compact-xs" leftSection={<ArrowLeftRight size={13} />} onClick={() => flip(side === 'source' ? 'previous' : 'source')}>
          Show {side === 'source' ? 'previous draft' : 'new version'}
        </Button>
        <Button size="compact-xs" variant="subtle" onClick={back}>
          Back
        </Button>
      </Group>
    </dialog>
  );
}
