import { tuningTime } from './tuning-time.ts';
import { Box, Button, Group, Text } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import type { ReactNode } from 'react';
import type { Tuning, TuningRoundKey, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import type { TuningViewerNote } from './tuning-note.ts';
import type { TuningViewerFrame } from './tuning-viewer.tsx';
import { colors } from '#web/shared/ui/theme.stylex.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

export type TuningNoteToRead = { note: TuningViewerNote; imageUrl?: string; text: string; close: () => void };

/** Opening a note is read-only. A compatible snapshot can be landed explicitly after reading it. */
export function TuningNoteRecall<P>({
  record, sourceSize,
  decided,
  round,
  tuning,
  renderPicture,
  apply,
}: {
  record: TuningNoteToRead; sourceSize: { width: number; height: number };
  decided: boolean;
  round: TuningRoundKey;
  tuning: Tuning<P>;
  renderPicture: (frame: TuningViewerFrame<P>) => ReactNode;
  apply: (values: TuningValues) => void;
}) {
  const ratio = sourceSize.width / sourceSize.height;
  const { note, imageUrl } = record;
  const { seen, snapshot } = note.context;
  const sameSource =
    round.epoch === snapshot.round.epoch &&
    round.project === snapshot.round.project &&
    JSON.stringify(round.subject) === JSON.stringify(snapshot.round.subject);
  const available = sameSource && tuning.knobs.every((k) => k.editor.validate(snapshot.values[k.id]));
  const take = { key: 'note', label: note.takeLabel ?? seen.side, values: snapshot.values };
  let picture: ReactNode;
  if (imageUrl) picture = <Box component="img" src={imageUrl} alt="Frame attached to this note" {...stylex.props(s.recalledImage)} />;
  else if (available)
    picture = renderPicture({
      side: seen.side,
      take,
      editable: false,
      audible: false,
      muted: true,
      playing: false,
      frame: seen.frame,
      resolved: tuning.resolve(round.subject, take.values),
    });
  else picture = <Text c={colors.dim}>Source changed · Frame grab unavailable</Text>;
  return (
    <Box {...stylex.props(s.root)}>
      <Box {...stylex.props(s.recalled)}><Box {...stylex.props(s.media, s.fit(`min(100cqw, ${ratio * 100}cqh)`, ratio, 0, 0))}>{picture}</Box></Box>
      <Group gap="gap" p="inset">
        <Text fw={600}>{take.label}</Text>
        <Text size="xs" c="dimmed">
          {seen.side} {available && `· ${tuningTime(seen.frame, tuning.resolve(round.subject, take.values).fps)}`} · {seen.quality}
        </Text>
        <Text {...stylex.props(s.grow)}>{record.text}</Text>
        <Button onClick={record.close}>Return to review</Button>
        <Button
          disabled={decided || !available}
          onClick={() => {
            apply(take.values);
            record.close();
          }}
        >
          Try these values
        </Button>
      </Group>
    </Box>
  );
}
