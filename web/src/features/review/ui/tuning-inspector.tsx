import { TuningAppearances } from './tuning-appearances.tsx';
import { tuningFieldOf } from '#lib/platform/tuning/studio/tuning-field.ts';
import { shadows } from '#web/shared/ui/shadows.ts';
import { Box, Text, Title, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { MessageSquare, Minus, Plus, X } from 'lucide-react';
import type { ResolvedTuning, TuningJson, TuningKnob, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

import { TuningScalarField } from './tuning-scalar-field.tsx';
import { tuningTargetName } from './tuning-picture-geometry.ts';

/** An inspector stays beside the picture even for controls with no visible occurrence. */
export function TuningInspector(props: {
  target: string | null;
  names?: Readonly<Record<string, string>>;
  frame: number; onSeek?: (frame: number) => void;
  selected: TuningKnob;
  knobs: readonly TuningKnob[];
  values: TuningValues;
  resolved: ResolvedTuning<unknown>;
  disabled: boolean;
  onSelect(id: string): void;
  onClose(): void;
  onNote(): void;
  onEdit: (value: TuningJson) => void;
  scalar: { begin: () => void; preview: (value: number) => void; land: (value: number) => void; cancel: () => void };
  stride?: { further: string; back: string; next(action: 'further' | 'back-off'): void };
}) {
  const { selected, values, resolved, names, target, disabled } = props;
  const value = values[selected.id];
  const field = tuningFieldOf(selected);
  const lane = resolved.lanes.find((l) => l.id === selected.id);
  const edge = lane?.grip;
  const moment = edge?.edge.span[edge.edge.grip];
  const targets = [...new Set(selected.placements.flatMap((p) => (p.target ? [tuningTargetName(p.target, names)] : [])))];
  const targetScenes = new Set(
    props.knobs.flatMap((k) =>
      k.placements.filter((p) => p.target === target).flatMap((p) => p.spans?.map((span) => span.from.scene) ?? []),
    ),
  );
  const step = selected.editor.step ?? 1;
  return (
    <Box component="aside" aria-label="Selected control" {...stylex.props(s.rail)}>
      <Box {...stylex.props(s.group)}>
        <Text component="span" size="xs" {...stylex.props(s.detail, s.grow)}>
          Selected {target ? 'target' : 'control'}
        </Text>
        <UnstyledButton aria-label="Close inspector" {...stylex.props(s.button)} onClick={() => props.onClose()}>
          <X size={13} />
        </UnstyledButton>
      </Box>
      <Title order={3} {...stylex.props(s.title)}>
        {target ? tuningTargetName(target, names) : selected.label}
      </Title>
      <Box {...stylex.props(s.section)}>
        {props.knobs
          .filter(
            (k) =>
              k.id === selected.id ||
              !target ||
              k.placements.some(
                (p) =>
                  p.target === target ||
                  (!p.target && k.editor.view === 'timing' && p.spans?.some((span) => targetScenes.has(span.from.scene))),
              ),
          )
          .map((k) => (
            <UnstyledButton
              key={k.id}
              aria-pressed={k.id === selected.id}
              {...stylex.props(s.tab, k.id === selected.id && s.active, k.id === selected.id && shadows.selectedControl)}
              onClick={() => props.onSelect(k.id)}
            >
              {k.label}
              <Text component="span" size="xs" aria-hidden="true">
                ›
              </Text>
            </UnstyledButton>
          ))}
      </Box>
      <Box {...stylex.props(s.section)}>
        {targets.length > 1 && (
          <Text component="span" size="xs" {...stylex.props(s.detail)}>
            {targets.join(' and ')}
          </Text>
        )}
        {lane && <TuningAppearances intervals={lane.intervals} frame={props.frame} seek={props.onSeek} />}
        {field?.({ value, label: selected.label, disabled, land: props.onEdit })}
        {!field && typeof value === 'number' && (
          <Box {...stylex.props(s.group)}>
            {selected.editor.view === 'number' && (
              <UnstyledButton
                disabled={disabled || value <= (selected.editor.min ?? -Infinity)}
                aria-label={`Decrease ${selected.label}`}
                {...stylex.props(s.button)}
                onClick={() => props.onEdit(Number((value - step).toFixed(9)))}
              >
                <Minus size={12} />
              </UnstyledButton>
            )}
            <Text component="strong" size="sm" {...stylex.props(s.readout)}>
              {Number(value.toFixed(3))} {selected.unit ?? ''}
            </Text>
            {selected.editor.view === 'number' && (
              <UnstyledButton
                disabled={disabled || value >= (selected.editor.max ?? Infinity)}
                aria-label={`Increase ${selected.label}`}
                {...stylex.props(s.button)}
                onClick={() => props.onEdit(Number((value + step).toFixed(9)))}
              >
                <Plus size={12} />
              </UnstyledButton>
            )}
          </Box>
        )}
        {!field && selected.editor.view === 'number' && typeof value === 'number' && (
          <TuningScalarField knob={selected} value={value} disabled={disabled} {...props.scalar} />
        )}
        {!field && selected.editor.view === 'choice' &&
          selected.editor.choices?.map((choice) => (
            <UnstyledButton
              key={JSON.stringify(choice)}
              disabled={disabled}
              aria-pressed={choice === value}
              {...stylex.props(s.button)}
              onClick={() => props.onEdit(choice)}
            >
              {typeof choice === 'string' ? choice : JSON.stringify(choice)}
            </UnstyledButton>
          ))}
        {props.stride && (
          <Box {...stylex.props(s.group)}>
            {(['further', 'back-off'] as const).map((action) => {
              const label = action === 'further' ? props.stride?.further : props.stride?.back;
              return (
                <UnstyledButton
                  key={action}
                  disabled={disabled || !label}
                  title={label}
                  {...stylex.props(s.button)}
                  onClick={() => props.stride?.next(action)}
                >
                  {action === 'further' ? 'Further' : 'Back off'}
                </UnstyledButton>
              );
            })}
          </Box>
        )}
        {edge && (
          <Box component="details">
            <Box component="summary">Details</Box>
            <Text component="p" size="xs" {...stylex.props(s.readout)}>
              {moment && 'cue' in moment ? moment.cue : edge.edge.grip} · f{edge.frame} · {(edge.frame / resolved.fps).toFixed(2)} s
            </Text>
            <Text component="span" size="xs" {...stylex.props(s.detail)}>
              {edge.edge.changesSceneEnd ? 'Following scenes shift' : 'Scene end stays here'}
            </Text>
          </Box>
        )}
      </Box>
      <UnstyledButton {...stylex.props(s.button)} onClick={() => props.onNote()}>
        <MessageSquare size={13} />
        Note here
      </UnstyledButton>
    </Box>
  );
}
