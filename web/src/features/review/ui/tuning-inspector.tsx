import { Box, Menu, Text, UnstyledButton } from '@mantine/core';
import { useElementSize, useLocalStorage } from '@mantine/hooks';
import * as stylex from '@stylexjs/stylex';
import { MessageSquare, RotateCcw, X, ChevronDown, Ellipsis } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ResolvedTuning, Tuning, TuningBeat, TuningJson, TuningKnob, TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { tuningTime } from './tuning-time.ts';
import { TuningAppearances } from './tuning-appearances.tsx';
import { TuningTrackField } from './tuning-track-field.tsx';
import { TuningControlField } from './tuning-control-field.tsx';
import { restoreTuningControls, tuningControlsDiffer, tuningGroupSpans } from './tuning-inspector-controls.ts';
import { tuningLaneAt } from './tuning-lane-clock.ts';
import { TuningPanelDivider } from './tuning-panel-divider.tsx';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

type Props = {
  beat?: TuningBeat; beforeEdit?: ResolvedTuning<unknown>; onBeat: (beat: TuningBeat) => void;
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
  if (director.beat && !group) return <Menu withinPortal position="bottom-end">
    <Menu.Target><UnstyledButton aria-label={`Restore ${target}`} title={`Restore ${target}`}
      {...stylex.props(s.textButton)}><Ellipsis size={15}/></UnstyledButton></Menu.Target>
    <Menu.Dropdown>
      <Menu.Item disabled={disabled || !tuningControlsDiffer(loaded, values, knobs)} onClick={() => restore(loaded)}>Reset to loaded value</Menu.Item>
      <Menu.Item disabled={disabled || !tuningControlsDiffer(baked, values, knobs)} onClick={() => restore(baked)}>Use baked value</Menu.Item>
    </Menu.Dropdown>
  </Menu>;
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

function Field({ knob, director, groupSpans }: { knob: TuningKnob; director: Props; groupSpans?: ReturnType<typeof tuningGroupSpans> }) {
  const { selected, values, resolved, onSeek, onSelect, disabled, beat } = director;
  const lane = tuningLaneAt(knob, resolved);
  const active = selected?.id === knob.id;
  const performance = ['property', 'events', 'strip'].includes(knob.editor.view);
  const edit = (value: TuningJson) => {
    if (!disabled && knob.editor.validate(value)) director.onEdit(knob.id, { ...values, [knob.id]: value });
  };
  const changed = tuningControlsDiffer(director.loaded, values, [knob]) || tuningControlsDiffer(director.baked, values, [knob]);
  return <Box component="section" aria-label={knob.label} {...stylex.props(s.section)}
    onFocusCapture={() => { if (!active) onSelect(knob.id); }}>
    <Box {...stylex.props(s.group)}>
      <UnstyledButton fz="sm" title={`Focus ${knob.label} on the timeline`} aria-pressed={active}
        {...stylex.props(s.fieldLabel, s.grow)} onClick={() => onSelect(knob.id)}>{knob.label}</UnstyledButton>
      {changed && <Resets knobs={[knob]} director={director} />}
    </Box>
    {knob.description && <Text size="sm" c="dimmed">{knob.description}</Text>}
    {performance ? (active || beat) && <TuningTrackField knob={knob} resolved={resolved}
      actions={{ disabled, frame: director.frame, fps: resolved.fps, seek: onSeek, edit, begin: () => director.begin(knob.id),
        preview: (v, f) => director.preview(knob.id, v, f), land: v => director.land(knob.id, v), cancel: director.cancel }} /> :
      <TuningControlField knob={knob} lane={lane} frame={director.frame} seek={onSeek} values={values} value={values[knob.id]}
        disabled={disabled} presets={director.presets} edit={edit} begin={() => director.begin(knob.id)}
        preview={(v, f) => director.preview(knob.id, v, f)} land={v => director.land(knob.id, v)} cancel={director.cancel} />}
    {onSeek && groupSpans && JSON.stringify(lane.intervals) !== JSON.stringify(groupSpans) &&
      <TuningAppearances intervals={lane.intervals} fps={resolved.fps} seek={onSeek}/>}
    {knob.comparison && <UnstyledButton disabled={disabled} {...stylex.props(s.button)}
      onClick={() => director.onCompare(knob)}>Compare {knob.comparison[0].label} / {knob.comparison[1].label}</UnstyledButton>}
  </Box>;
}

function BeatControls({beat, director}: { beat: TuningBeat; director: Props }) {
  const { knobs, selected } = director;
  const details = beat.details?.flatMap(id => knobs.find(k => k.id === id) ?? []) ?? [];
  const [more, setMore] = useState(false);
  const detail = details.find(k => k.id === selected?.id);
  const open = more || !!detail;
  return <>
    {beat.controls.map(id => {
      const knob = knobs.find(k => k.id === id);
      return knob && <Field key={id} knob={knob} director={director}/>;
    })}
    {details.length > 0 && <Box {...stylex.props(s.section)}>
      <UnstyledButton aria-expanded={open} onClick={() => {
        setMore(!open);
        if (detail && open) director.onSelect(beat.controls[0]);
      }} {...stylex.props(s.textButton)}><ChevronDown size={14}/>More controls</UnstyledButton>
      {open && <Box component="select" aria-label="Detailed control" value={detail?.id ?? ''} {...stylex.props(s.input)}
        onChange={e => director.onSelect(e.currentTarget.value)}>
        <option value="" disabled>Choose a control…</option>
        {details.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
      </Box>}
    </Box>}
    {detail && <Field key={detail.id} knob={detail} director={director}/>}
  </>;
}

function BeatHeader({beat, director}: {beat: TuningBeat; director: Props}) {
  const { resolved, beforeEdit } = director;
  const beats = resolved.beats ?? [];
  const scenes = [...new Set(beats.map(b => b.scene))];
  const changed = resolved.beats?.filter(b => b.id !== beat.id && b.scene === beat.scene && beforeEdit?.beats?.some(old => old.id === b.id && old.from !== b.from));
  return <>
    <Box component="select" fz="md" aria-label="Choose a beat to direct" value={beat.id} {...stylex.props(s.input, s.groupSelect)}
      onChange={e => { const next = resolved.beats?.find(b => b.id === e.currentTarget.value); if (next) director.onBeat(next); }}>
      {scenes.map(scene => <optgroup key={scene ?? ''} label={scene ?? 'Beats'}>
        {beats.filter(b => b.scene === scene).map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
      </optgroup>)}
    </Box>
    <Text size="sm">{beat.description}</Text>
    {director.onSeek && <TuningAppearances intervals={[beat]} fps={resolved.fps} seek={director.onSeek}/>}
    {!!changed?.length && <Text size="xs" role="status">{changed.slice(0, 3).map(b => `${b.label} now starts at ${tuningTime(b.from, resolved.fps)}.`).join(' ')}</Text>}
  </>;
}

/** The selected subject stays open while its related fields are adjusted. */
export function TuningInspector(props: Props) {
  const { selected, resolved, knobs, groups, onSeek, beat } = props;
  const [width, setWidth] = useLocalStorage({ key: 'tuning-inspector-width', defaultValue: 360 });
  const { ref, width: displayedWidth } = useElementSize();
  const available = useMemo(() => {
    const allowed = new Set(knobs.map(k => k.id));
    return groups.map(g => ({ ...g, knobs: g.knobs.filter(k => allowed.has(k.id)) })).filter(g => g.knobs.length);
  }, [groups, knobs]);
  const group = available.find(g => g.knobs.some(k => k.id === selected?.id)) ?? available[0];
  const lanes = useMemo(() => group?.knobs.map(k => tuningLaneAt(k, resolved)) ?? [], [group, resolved]);
  const spans = useMemo(() => tuningGroupSpans(lanes), [lanes]);
  return <>
    <TuningPanelDivider axis="width" label="Controls panel width" value={displayedWidth || width} min={208} max={720} onChange={setWidth} />
    <Box ref={ref} component="aside" aria-label="Direction controls" {...stylex.props(s.rail, s.railWidth(width))}>
      <Box {...stylex.props(s.railHeader)}>
        <Box {...stylex.props(s.group)}>
          <Text size="sm" fw={600} {...stylex.props(s.grow)}>{beat ? beat.scene ?? 'Direct a beat' : 'Direct this moment'}</Text>
          <UnstyledButton title="Hide controls" aria-label="Hide controls panel" {...stylex.props(s.textButton)} onClick={props.onClose}>
            <X size={15} />
          </UnstyledButton>
        </Box>
        {beat && <BeatHeader beat={beat} director={props}/>}
        {!beat && group && (available.length === 1
          ? <Text size="lg" fw={600}>{group.label}</Text>
          : <Box component="select" fz="md" aria-label="Choose what to direct" value={group.id} {...stylex.props(s.input, s.groupSelect)}
            onChange={e => {
              const next = available.find(g => g.id === e.currentTarget.value);
              if (next) props.onSelect(next.knobs[0].id);
            }}>
            {available.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
          </Box>)}
        {!beat && group?.description && <Text size="sm" c="dimmed">{group.description}</Text>}
        {!beat && group && <Box {...stylex.props(s.groupMeta)}>
          {onSeek && <TuningAppearances intervals={spans} fps={resolved.fps} seek={onSeek} />}
          <Resets knobs={group.knobs} group director={props} />
        </Box>}
      </Box>
      {beat ? <BeatControls key={beat.id} director={props} beat={beat}/> :
        group?.knobs.map(knob => <Field key={knob.id} knob={knob} director={props} groupSpans={spans}/>)}
      <Box {...stylex.props(s.section)}>
        {!group && <Text size="sm">You can leave a direction on this picture.</Text>}
        <UnstyledButton disabled={props.disabled} {...stylex.props(s.button)} onClick={props.onNote}>
          <MessageSquare size={14} />Note on this moment
        </UnstyledButton>
      </Box>
    </Box>
  </>;
}
