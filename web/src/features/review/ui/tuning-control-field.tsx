import { sameTuningValue } from '#lib/platform/tuning/models/tuning-values.ts';
import { Box, Group, Text } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useState } from 'react';
import { tuningFieldOf } from '#lib/platform/tuning/studio/tuning-field.ts';
import { isResponseCurve } from '#lib/platform/tuning/models/response-curve.ts';
import { isTuningCurve, tuningCurveAt } from '#lib/platform/tuning/models/tuning-curve.ts';
import type { TuningJson, TuningKnob, TuningResolvedLane, TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { TuningFeelField } from './tuning-feel-field.tsx';
import { TuningColorField } from './tuning-color-field.tsx';
import { TuningResponsePlot } from './tuning-response-plot.tsx';
import { TuningResponseField } from './tuning-response-field.tsx';
import { TuningScalarField } from './tuning-scalar-field.tsx';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

type FieldProps = {
  knob: TuningKnob; value: TuningJson; values: TuningValues; lane: TuningResolvedLane; disabled: boolean; presets: readonly TuningTake[];
  frame: number; seek?: (frame: number) => void; edit: (value: TuningJson) => void; begin: () => void; preview: (value: TuningJson, frame?: number) => void; land: (value: TuningJson) => void; cancel: () => void;
};

function NumericEntry({ knob, value, disabled, edit, lane }: Pick<FieldProps, 'knob' | 'disabled' | 'edit' | 'lane'> & { value: number }) {
  const [text, write] = useState<string>();
  const bounds = lane.grip?.bounds;
  const min = bounds?.min ?? knob.editor.min, max = bounds?.extend ? undefined : bounds?.max ?? knob.editor.max;
  const { step } = knob.editor;
  const invalid = text !== undefined && (!text.trim() || !knob.editor.validate(Number(text))
    || (min !== undefined && Number(text) < min) || (max !== undefined && Number(text) > max));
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
    {invalid && <Text size="xs" role="status">Enter {max === undefined ? `${min ?? 0} or more` : `${min}–${max}`}{step !== undefined && ` in steps of ${step}`}.</Text>}
  </>;
}

function choiceLabel(choice: TuningJson) {
  if (typeof choice === 'boolean') return choice ? 'On' : 'Off';
  return typeof choice === 'string' ? choice : JSON.stringify(choice);
}

function CurveField({ knob, presets, value, values, lane, disabled, edit }: FieldProps) {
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
  const start = lane.curve?.[0]?.frame ?? 0, end = lane.curve?.at(-1)?.frame ?? 0;
  const progress = end > start ? lane.curve?.map(sample => (sample.frame - start) / (end - start)) : undefined;
  const samples = lane.curve?.map(sample => sample.value) ?? Array.from({ length: 49 }, (_, i) => {
    if (knob.editor.response) return knob.editor.response(value, i / 48, values);
    return isTuningCurve(value) && value !== 'original' ? tuningCurveAt(value, i / 48, x => x) : NaN;
  });
  return <><Box component="select" aria-label={knob.label} value={index} disabled={disabled}
    onChange={e => edit(options[Number(e.currentTarget.value)].value)} {...stylex.props(s.input)}>
    {index === -1 && <option value={-1}>Custom curve</option>}
    {options.map((option, i) => <option key={option.label} value={i}>{option.label}</option>)}
  </Box>
    {samples.length > 1 && samples.every(Number.isFinite) && <TuningResponsePlot label={`${knob.label} response`}
      values={samples} progress={progress} low={Math.min(0, ...samples)} high={Math.max(1, ...samples)} />}
  </>;
}

export function TuningControlField(props: FieldProps) {
  const { knob, value, disabled, edit } = props;
  const field = tuningFieldOf(knob);
  if (field) return field({ value, label: knob.label, disabled, land: edit });
  if (knob.editor.view === 'color' && typeof value === 'string') return <TuningColorField {...props} value={value} />;
  if (knob.editor.view === 'choice') {
    const choices = knob.editor.choices ?? [];
    return <Box component="select" aria-label={knob.label} value={choices.indexOf(value)} disabled={disabled}
      onChange={e => edit(choices[Number(e.currentTarget.value)])} {...stylex.props(s.input)}>
      {choices.map((choice, i) => <option key={JSON.stringify(choice)} value={i}>{choiceLabel(choice)}</option>)}
    </Box>;
  }
  if (knob.editor.view === 'curve') return <CurveField {...props} />;
  if (knob.editor.view === 'response' && isResponseCurve(value)) return <TuningResponseField {...props} value={value} />;
  if (typeof value === 'number' && knob.editor.view === 'feel') return <>
    <TuningFeelField {...props} value={value} />
    <NumericEntry {...props} value={value} />
  </>;
  if (typeof value === 'number') {
    const bounds = props.lane.grip?.bounds;
    const { min, max } = bounds ?? knob.editor;
    if (min === undefined || max === undefined) return <NumericEntry {...props} value={value}/>;
    const display = [Number(value.toFixed(3)), knob.unit].filter(v => v !== undefined).join(' ');
    return <Box {...stylex.props(s.scalar)}>
      <TuningScalarField {...props} value={value} label={knob.label} display={display} min={min} max={max}
        step={knob.editor.step} accepts={next => knob.editor.validate(next)}/>
      {bounds?.extend ? <NumericEntry {...props} value={value}/> : <Text component="output" size="sm">{display}</Text>}
    </Box>;
  }
  return null;
}
