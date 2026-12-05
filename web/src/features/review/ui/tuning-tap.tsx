import { Button, Group, Text } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useLayoutEffect, useRef, useState } from 'react';
import { tuningJoin, tuningNudge, type TuningLanesProps } from './tuning-lane-clock.ts';
import { colors, radius, spacing } from '#web/shared/ui/theme.stylex.ts';

const styles = stylex.create({
  dialog: { insetBlockStart: 'auto', marginBottom: '86px', maxWidth: '95vw', borderRadius: radius.control,
    backgroundColor: colors.panel, color: colors.cream, borderWidth: '1px', borderColor: colors.mark, padding: spacing.inset },
});

export function TuningTap({ dock, id, close }: { dock: TuningLanesProps; id: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [origin] = useState(dock.resolved);
  const lane = origin.lanes.find(l => l.id === id)!;
  const start = lane.grip!.frame;
  const [sample, preview] = useState<{ frame: number; raw: number; values: typeof dock.values }>();
  const knob = dock.knobs.find(k => k.id === id)!;
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  function place(raw: number, nudge?: number) {
    const next = nudge ? tuningNudge(origin, dock.resolve, id, sample?.frame ?? start, nudge) : undefined;
    const values = next?.values ?? origin.moveEdge(id, raw);
    const clock = dock.resolve(values);
    const edge = clock.lanes.find(l => l.id === id)!;
    const frame = edge.grip!.frame;
    preview({ frame, raw, values });
    dock.onTapPreview?.(values);
  }
  function tap() {
    // Sample the playing pane in the input handler, before React paints the next transport frame.
    const frame = dock.mediaFrame?.();
    if (frame !== undefined) place(frame);
  }
  function cancel() { dock.onCancel(); close(); }
  const delta = (sample?.frame ?? start) - start;
  const direction = delta === 0 ? 'change' : ['earlier','later'][Number(delta > 0)];
  return <dialog ref={dialog} aria-label={`Place ${knob.label}`} {...stylex.props(styles.dialog)}
    onCancel={event => { event.preventDefault(); cancel(); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') event.preventDefault();
      if (event.code === 'Space') { event.preventDefault(); if (!event.repeat) tap(); }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); place(sample?.raw ?? start, event.key === 'ArrowLeft' ? -1 : 1); }
    }} onKeyUp={event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); cancel(); }
    }}>
    <Text fw={600}>{knob.label}</Text>
    <Text size="xs" role="status">{sample ? `Tap f${sample.raw} → f${sample.frame} · ${Math.abs(delta)}f ${direction}` : `Listen from the lead-in · original f${start}`}
      {' · '}{lane.grip!.edge.changesSceneEnd ? 'following scenes shift' : 'scene end fixed'}</Text>
    <Group gap="tight" mt="gap">
      <Button onPointerDown={e => { if (e.button === 0) tap(); }} onClick={e => { if (e.detail === 0) tap(); }}>{sample ? 'Retap' : 'Tap'} · Space</Button>
      <Button disabled={!sample} onClick={() => { if (sample) {
        const clock = dock.resolve(sample.values);
        dock.onLand(sample.values, id, tuningJoin(clock, clock.lanes.find(l => l.id === id)!, sample.frame, false)); close();
      } }}>Accept</Button>
      <Button onClick={cancel}>Cancel</Button>
    </Group>
  </dialog>;
}
