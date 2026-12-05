import { sameTuningValue } from '#lib/platform/tuning/models/tuning-values.ts';
import { Box, Group, Text } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useState } from 'react';
import { tuningFieldOf } from '#lib/platform/tuning/studio/tuning-field.ts';
import { isTuningCurve } from '#lib/platform/tuning/models/tuning-curve.ts';
import type { TuningJson, TuningKnob, TuningTake } from '#lib/platform/tuning/models/tuning.ts';
import { TuningScalarField } from './tuning-scalar-field.tsx';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

type FieldProps = {
  knob: TuningKnob; value: TuningJson; disabled: boolean; presets: readonly TuningTake[];
  edit: (value: TuningJson) => void; begin: () => void; preview: (value: number) => void; land: (value: number) => void; cancel: () => void;
};

function NumericEntry({ knob, value, disabled, edit }: Pick<FieldProps, 'knob' | 'disabled' | 'edit'> & { value: number }) {
  const [text, write] = useState<string>();
  const { min, max, step } = knob.editor;
  const invalid = text !== undefined && (!text.trim() || !knob.editor.validate(Number(text)));
  function commit() {
    if (text === undefined) return;
    if (!invalid && value !== Number(text)) edit(Number(text));
    write(undefined);
  }
  return <>
    <Group wrap="nowrap" gap="tight">
      <Box component="input" type="number" aria-label={`${knob.label} value`} aria-invalid={invalid}
        min={min} max={max} step={step ?? 'any'} disabled={disabled} value={text ?? value}
        onChange={e => write(e.currentTarget.value)} onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.stopPropagation(); write(undefined); }
          if (e.key === 'Enter' && e.currentTarget.reportValidity()) { e.preventDefault(); commit(); }
        }}
        {...stylex.props(s.input, s.number)} />
      {knob.unit && <Text size="sm" {...stylex.props(s.detail)}>{knob.unit}</Text>}
    </Group>
    {invalid && <Text size="xs" role="status">Enter {min}–{max}{step !== undefined && ` in steps of ${step}`}.</Text>}
  </>;
}

function choiceLabel(choice: TuningJson) {
  if (typeof choice === 'boolean') return choice ? 'On' : 'Off';
  return typeof choice === 'string' ? choice : JSON.stringify(choice);
}

function CurveField({ knob, presets, value, disabled, edit }: FieldProps) {
  const curves = [
    { label: 'As authored', value: knob.initial },
    ...presets.map(take => ({ label: take.label, value: take.values[knob.id] })).filter(option => isTuningCurve(option.value)),
    { label: 'Even speed', value: { x1: 1/3, y1: 1/3, x2: 2/3, y2: 2/3 } },
    { label: 'Build speed', value: { x1: 0.42, y1: 0, x2: 1, y2: 1 } },
    { label: 'Ease to a stop', value: { x1: 0, y1: 0, x2: 0.58, y2: 1 } },
  ];
  const options = curves.filter((candidate, index) =>
    curves.findIndex(option => sameTuningValue(option.value, candidate.value)) === index);
  const index = options.findIndex(option => sameTuningValue(option.value, value));
  return <Box component="select" aria-label={knob.label} value={index} disabled={disabled}
    onChange={e => edit(options[Number(e.currentTarget.value)].value)} {...stylex.props(s.input)}>
    {index === -1 && <option value={-1}>Custom curve</option>}
    {options.map((option, i) => <option key={option.label} value={i}>{option.label}</option>)}
  </Box>;
}

export function TuningControlField(props: FieldProps) {
  const { knob, value, disabled, edit } = props;
  const field = tuningFieldOf(knob);
  if (field) return field({ value, label: knob.label, disabled, land: edit });
  if (knob.editor.view === 'choice') {
    const choices = knob.editor.choices ?? [];
    return <Box component="select" aria-label={knob.label} value={choices.indexOf(value)} disabled={disabled}
      onChange={e => edit(choices[Number(e.currentTarget.value)])} {...stylex.props(s.input)}>
      {choices.map((choice, i) => <option key={JSON.stringify(choice)} value={i}>{choiceLabel(choice)}</option>)}
    </Box>;
  }
  if (knob.editor.view === 'curve') return <CurveField {...props} />;
  if (typeof value === 'number') return <Box {...stylex.props(s.scalar)}>
    <TuningScalarField {...props} value={value} />
    <NumericEntry {...props} value={value} />
  </Box>;
  return null;
}
