import { Box, Text, UnstyledButton } from '@mantine/core';
import { useElementSize, useLocalStorage } from '@mantine/hooks';
import * as stylex from '@stylexjs/stylex';
import { MessageSquare, RotateCcw, X } from 'lucide-react';
import { useMemo } from 'react';
import type { ResolvedTuning, Tuning, TuningJson, TuningKnob, TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { tuningTime } from './tuning-time.ts';
import { poseHandleFrame } from '#lib/platform/tuning/models/pose-handle.ts';
import { TuningAppearances } from './tuning-appearances.tsx';
import { TuningControlField } from './tuning-control-field.tsx';
import { restoreTuningControls, tuningControlsDiffer, tuningGroupSpans } from './tuning-inspector-controls.ts';
import { tuningLaneAt } from './tuning-lane-clock.ts';
import { TuningPanelDivider } from './tuning-panel-divider.tsx';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

type Props = {
  groups: Tuning<unknown>['groups']; selected?: TuningKnob; knobs: readonly TuningKnob[]; presets: readonly TuningTake[];
  values: TuningValues; loaded: TuningValues; baked: TuningValues; resolved: ResolvedTuning<unknown>; disabled: boolean; frame: number;
  onSelect: (id: string) => void; onClose: () => void; onNote: () => void; onSeek?: (frame: number) => void;
  onCompare: (knob: TuningKnob) => void;
  onEdit: (id: string, values: TuningValues) => void;
  begin: (id: string) => void; preview: (id: string, value: TuningJson, frame?: number) => void; land: (id: string, value: TuningJson) => void; cancel: () => void;
};

function Resets({ knobs, group, director }: { knobs: readonly TuningKnob[]; group?: boolean; director: Props }) {
  const { loaded, baked, values, disabled, onEdit } = director;
  const target = group ? 'group' : knobs[0].label;
  const restore = (source: TuningValues) => onEdit(knobs[0].id, restoreTuningControls(values, source, knobs));
  return <Box {...stylex.props(s.group)}>
    <UnstyledButton aria-label={`Reset ${target} to loaded values`} title="Restore the settings from when you opened this draft"
      disabled={disabled || !tuningControlsDiffer(loaded, values, knobs)}
      {...stylex.props(s.textButton)} onClick={() => restore(loaded)}>
      <RotateCcw size={12} />{group ? 'Reset group' : 'Reset'}
    </UnstyledButton>
    {tuningControlsDiffer(loaded, baked, knobs) && <UnstyledButton aria-label={`Restore ${target} to baked values`}
      title="Restore the settings in the source" disabled={disabled || !tuningControlsDiffer(baked, values, knobs)}
      {...stylex.props(s.textButton)} onClick={() => restore(baked)}>Use baked {group ? 'settings' : 'value'}</UnstyledButton>}
  </Box>;
}

/** The selected subject stays open while its related fields are adjusted. */
export function TuningInspector(props: Props) {
  const { selected, values, resolved, knobs, groups, onSeek } = props;
  const [width, setWidth] = useLocalStorage({ key: 'tuning-inspector-width', defaultValue: 360 });
  const { ref, width: displayedWidth } = useElementSize();
  const available = useMemo(() => {
    const allowed = new Set(knobs.map(k => k.id));
    return groups.map(g => ({ ...g, knobs: g.knobs.filter(k => allowed.has(k.id)) })).filter(g => g.knobs.length);
  }, [groups, knobs]);
  const group = available.find(g => g.knobs.some(k => k.id === selected?.id)) ?? available[0];
  const lanes = useMemo(() => group?.knobs.map(k => tuningLaneAt(k, resolved)) ?? [], [group, resolved]);
  const spans = useMemo(() => tuningGroupSpans(lanes), [lanes]);
  const beatKnobs = group?.knobs.filter(k => k.editor.view === 'beat') ?? [];
  const performances = resolved.performances?.filter(p => p.beats.some(b => beatKnobs.some(k => k.id === b.drag?.knob)));
  const comparison = (knob: TuningKnob) => knob.comparison && <UnstyledButton disabled={props.disabled} {...stylex.props(s.button)}
    onClick={() => props.onCompare(knob)}>Compare {knob.comparison[0].label} / {knob.comparison[1].label}</UnstyledButton>;
  return <>
    <TuningPanelDivider axis="width" label="Controls panel width" value={displayedWidth || width} min={208} max={720} onChange={setWidth} />
    <Box ref={ref} component="aside" aria-label="Direction controls" {...stylex.props(s.rail, s.railWidth(width))}>
      <Box {...stylex.props(s.railHeader)}>
        <Box {...stylex.props(s.group)}>
          <Text size="sm" fw={600} {...stylex.props(s.grow)}>Direct this moment</Text>
          <UnstyledButton title="Hide controls" aria-label="Hide controls panel" {...stylex.props(s.textButton)} onClick={props.onClose}>
            <X size={15} />
          </UnstyledButton>
        </Box>
        {group && (available.length === 1
          ? <Text size="lg" fw={600}>{group.label}</Text>
          : <Box component="select" fz="md" aria-label="Choose what to direct" value={group.id} {...stylex.props(s.input, s.groupSelect)}
            onChange={e => {
              const next = available.find(g => g.id === e.currentTarget.value);
              if (next) props.onSelect(next.knobs[0].id);
            }}>
            {available.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
          </Box>)}
        {group?.description && <Text size="sm" c="dimmed">{group.description}</Text>}
        {group && <Box {...stylex.props(s.groupMeta)}>
          {onSeek && <TuningAppearances intervals={spans} fps={resolved.fps} seek={onSeek} />}
          <Resets knobs={group.knobs} group director={props} />
        </Box>}
      </Box>
      {performances?.map(performance => <Box component="section" key={performance.id} aria-label={performance.label} {...stylex.props(s.section)}>
        <Text size="sm" fw={600}>{performance.label}</Text>
        <Text size="xs" c="dimmed">Choose a beat to see its pose. Drag its flag on the timeline to change the timing.</Text>
        <Box {...stylex.props(s.beatIndex)}>
          {performance.beats.map(beat => <UnstyledButton key={beat.id} title={tuningTime(beat.frame, resolved.fps)}
            aria-pressed={!!beat.drag && beat.drag.knob === selected?.id}
            onClick={() => { if (beat.drag) props.onSelect(beat.drag.knob); onSeek?.(beat.frame); }}
            {...stylex.props(s.textButton, !!beat.drag && beat.drag.knob === selected?.id && s.pressedBeat)}>{beat.label}</UnstyledButton>)}
        </Box>
        {selected?.editor.view === 'beat' && performance.beats.some(b => b.drag?.knob === selected.id) &&
          <><Resets knobs={[selected]} director={props} />{comparison(selected)}</>}
      </Box>)}
      {group?.knobs.map((knob, index) => {
        if (knob.editor.view === 'beat') return null;
        const lane = lanes[index];
        const ownSpans = JSON.stringify(lane.intervals) !== JSON.stringify(spans);
        return <Box component="section" key={knob.id} aria-label={knob.label} {...stylex.props(s.section)}
          onFocusCapture={() => { if (selected?.id !== knob.id) props.onSelect(knob.id); }}>
          <Box {...stylex.props(s.group)}>
            <UnstyledButton fz="sm" title={`Focus ${knob.label} on the timeline`} aria-pressed={selected?.id === knob.id}
              {...stylex.props(s.fieldLabel, s.grow)} onClick={() => props.onSelect(knob.id)}>{knob.label}</UnstyledButton>
            <Resets knobs={[knob]} director={props} />
          </Box>
          <TuningControlField knob={knob} lane={lane} frame={props.frame} seek={props.onSeek} values={values} value={values[knob.id]} disabled={props.disabled} presets={props.presets}
            edit={v => { if (knob.editor.validate(v)) props.onEdit(knob.id, { ...values, [knob.id]: v }); }}
            begin={() => props.begin(knob.id)} preview={(v, f) => props.preview(knob.id, v, f)} land={v => props.land(knob.id, v)} cancel={props.cancel} />
          {knob.editor.view === 'pose' && onSeek && <UnstyledButton fz="xs" aria-label={`Show ${knob.label} on picture`}
            {...stylex.props(s.textButton)} onClick={() => {
              const frame = poseHandleFrame(resolved, lane);
              if (frame !== null) { props.onSelect(knob.id); onSeek(frame); }
            }}>Show on picture</UnstyledButton>}
          {comparison(knob)}
          {ownSpans && onSeek && <TuningAppearances intervals={lane.intervals} fps={resolved.fps} seek={onSeek} />}
        </Box>;
      })}
      <Box {...stylex.props(s.section)}>
        {!group && <Text size="sm">You can leave a direction on this picture.</Text>}
        <UnstyledButton disabled={props.disabled} {...stylex.props(s.button)} onClick={props.onNote}>
          <MessageSquare size={14} />Note on this moment
        </UnstyledButton>
      </Box>
    </Box>
  </>;
}
