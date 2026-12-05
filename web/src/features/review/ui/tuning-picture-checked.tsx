import { Box, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { Clock3, Image, Layers, RefreshCw, ScanLine } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { TuningFrameJob, TuningFrameRequest, TuningReview } from '#lib/platform/tuning/models/tuning.ts';
import { colors, fonts, radius, spacing } from '#web/shared/ui/theme.stylex.ts';

const styles = stylex.create({
  strip: {
    display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: spacing.gap, paddingInline: spacing.inset,
    minHeight: spacing.bar, paddingBlock: spacing.tight, backgroundColor: colors.panel, color: colors.cream,
    borderTopStyle: 'solid', borderTopWidth: '1px', borderTopColor: colors.line,
  },
  state: { display: 'inline-flex', alignItems: 'center', gap: spacing.gap, fontWeight: 600 },
  qualifier: { color: colors.dim, fontWeight: 400 },
  action: {
    display: 'inline-flex', alignItems: 'center', gap: spacing.tight, minHeight: spacing.row,
    borderRadius: radius.control, paddingInline: spacing.gap, color: colors.cream, 
    backgroundColor: { default: colors.raised, ':hover': colors.line, ':disabled': colors.raised },
  },
  controls: { marginInlineStart: 'auto', display: 'flex', gap: spacing.gap, alignItems: 'center', flexWrap: 'wrap' },
  stamp: { fontFamily: fonts.mono, color: colors.dim, fontVariantNumeric: 'tabular-nums' },
  failure: { color: colors.danger, },
});
type ReadyFrame = Extract<TuningFrameJob, { state: 'ready' }>;
type CheckedProps = { timeFor: (request: TuningFrameRequest) => string; describe: (values: TuningFrameRequest['values']) => string; review: TuningReview; request: TuningFrameRequest; onShow: (job: ReadyFrame) => void; hasEvidence?: boolean; previous?: boolean };
type PendingFrame = { state: 'starting'; request: TuningFrameRequest };
type Failure = { state: 'failed'; request: TuningFrameRequest; reason: string };
type CheckedState = PendingFrame | TuningFrameJob | Failure;

function checkedButtonText(job: CheckedState | null) {
  switch (job?.state) {
    case 'failed': return 'Retry';
    case 'queued':
    case 'starting': return 'Waiting to render';
    case 'drawing': return 'Rendering';
    case 'ready': return 'Show checked frame';
    default: return 'Check frame at final quality';
  }
}

/** Only a deliberate click requests a frame. Completed jobs keep the exact frame and values the worker received. */
export function TuningPictureChecked(props: CheckedProps) {
  return <CheckedFrame key={JSON.stringify(props.request.round)} {...props} />;
}

function CheckedFrame({ timeFor, describe, review, request, onShow, hasEvidence = true, previous = true }: CheckedProps) {
  const [job, setJob] = useState<CheckedState | null>(null);
  const [proofs, setProofs] = useState<readonly ReadyFrame[]>([]);
  const generation = useRef(0), timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    return () => { generation.current += 1; window.clearTimeout(timer.current); };
  }, []);
  function render(captured: TuningFrameRequest) {
    const generationAtStart = ++generation.current;
    window.clearTimeout(timer.current);
    setJob({ state: 'starting', request: captured });
    const failed = (cause: unknown) => {
      if (generation.current === generationAtStart) setJob({ state: 'failed', request: captured, reason: cause instanceof Error ? cause.message : String(cause) });
    };
    const receive = (next: TuningFrameJob) => {
      if (generation.current !== generationAtStart) return;
      setJob(next);
      if (next.state === 'ready') setProofs(all => [...all.filter(p => p.id !== next.id), next]);
      if (next.state === 'queued' || next.state === 'drawing') {
        timer.current = window.setTimeout(() => { void review.frameJob(next.id).then(receive, failed); }, 350);
      }
    };
    void review.requestFrame(captured).then(receive, failed);
  }
  const working = job?.state === 'starting' || job?.state === 'queued' || job?.state === 'drawing';
  const changed = !!job && JSON.stringify(job.request) !== JSON.stringify(request);
  let ButtonIcon = ScanLine;
  if (working) ButtonIcon = Clock3;
  if (job?.state === 'ready') ButtonIcon = Image;
  if (job?.state === 'failed') ButtonIcon = RefreshCw;
  return <Box component="section" aria-label="Checked frame" {...stylex.props(styles.strip)}>
    <Box fz="sm" {...stylex.props(styles.state)}><Layers size={14} />{hasEvidence ? 'Last checked' : 'Full-quality frame'}
      {previous && <Text component="span" inherit {...stylex.props(styles.qualifier)}>· previous values</Text>}
    </Box>
    <Box {...stylex.props(styles.controls)}>
      {job?.state === 'failed' && <Text component="span" role="alert" {...stylex.props(styles.failure)}>{job.reason}</Text>}
      {proofs.map(proof => <UnstyledButton key={proof.id} {...stylex.props(styles.action)} onClick={() => onShow(proof)}>
        <Box component="img" w={48} src={proof.imageUrl} alt="" />Checked {describe(proof.request.values)} · {timeFor(proof.request)}
      </UnstyledButton>)}
      {job?.state !== 'ready' && <UnstyledButton fz="sm" disabled={working} aria-live="polite" {...stylex.props(styles.action)} onClick={() => {
        render(job?.state === 'failed' ? job.request : request);
      }}><ButtonIcon size={14} />{checkedButtonText(job)}{job?.state === 'failed' && ` ${describe(job.request.values)} · ${timeFor(job.request)}`}</UnstyledButton>}
      {changed && !working && <UnstyledButton fz="sm" {...stylex.props(styles.action)} onClick={() => render(request)}>
        <ScanLine size={14} />Check frame at final quality
      </UnstyledButton>}
    </Box>
  </Box>;
}
