import { Box, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { Maximize, MessageSquare, Pause, Play, Undo2, Volume2, VolumeX } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatReviewTimecode } from '#lib/output/review/models/review-timeline-geometry.ts';
import { useHotkeyLabel } from '#web/shared/ui/use-hotkey-label.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';
import type { useTuningTransport } from './use-tuning-transport.ts';

export function TuningToolbar({ transport, video, fps, motion, frames, togglePlay, muted, toggleMute,
  present, toggleFull, decided, noteHere, canUndo, undo, actual, toggleZoom, children }: {
  transport: ReturnType<typeof useTuningTransport>; video: boolean; fps: number; motion: boolean; frames: number;
  togglePlay: () => void; muted: boolean; toggleMute: () => void; present: boolean; toggleFull: () => void;
  decided: boolean; noteHere: () => void; canUndo: boolean; undo: () => void; actual: boolean; toggleZoom: () => void; children: ReactNode;
}) {
  const playKey = useHotkeyLabel('Play'), noteKey = useHotkeyLabel('Note here');
  return (
      <Box {...stylex.props(s.bar)}>
        {video && (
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
              {formatReviewTimecode(transport.frame, fps)}{' '}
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
            <UnstyledButton aria-label={muted ? 'Unmute' : 'Mute'} {...stylex.props(s.button)} onClick={toggleMute}>
              {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </UnstyledButton>
          </>
        )}
        {!present && (
          <>
            <UnstyledButton {...stylex.props(s.button)} disabled={decided} onClick={noteHere} title={noteKey ?? undefined}>
              <MessageSquare size={13} /> Note
            </UnstyledButton>
            <UnstyledButton disabled={!canUndo} {...stylex.props(s.button)} onClick={undo}>
              <Undo2 size={13} /> Undo
            </UnstyledButton>
            <UnstyledButton
              {...stylex.props(s.button)}
              aria-pressed={actual}
              onClick={toggleZoom}
            >
              {actual ? 'Fit' : '1:1'}
            </UnstyledButton>
          </>
        )}
        <UnstyledButton {...stylex.props(s.button)} aria-label="Full frame" aria-pressed={present} onClick={toggleFull}>
          <Maximize size={13} />
        </UnstyledButton>
        {children}
      </Box>
  );
}
