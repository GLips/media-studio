import { Box, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useState, type ReactNode } from 'react';
import { actionSpanFrames, type BoundAction, type ActionPlacement } from '#lib/platform/tuning/models/action-strip.ts';
import type { BoundEvents, EventEdits } from '#lib/platform/tuning/models/event-track.ts';
import type { PropertyKey, PropertyRun } from '#lib/platform/tuning/models/property-keys.ts';
import { retimePropertyKey, retimeTrackEvent } from '#lib/platform/tuning/models/property-retime.ts';
import type { BoundProperty } from '#lib/platform/tuning/models/property-track.ts';
import type { ResolvedTuning, TuningJson, TuningKnob } from '#lib/platform/tuning/models/tuning.ts';
import { sameTuningValue } from '#lib/platform/tuning/models/tuning-values.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

type Actions = { disabled: boolean; frame: number; seek?: (frame: number) => void; edit: (value: TuningJson) => void };
function showValue(value: TuningJson) {
  if (typeof value === 'number') return String(Number(value.toFixed(3)));
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function Button({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return <UnstyledButton type="button" disabled={disabled} {...stylex.props(s.button)} onClick={onClick}>{children}</UnstyledButton>;
}

/** Keep partial numbers in the input. Each finished entry lands one full, validated value. */
function Numeric({ label, value, commit, disabled, min, max, step, whole, accepts }: {
  label: string; value: number; commit: (next: number) => void; disabled: boolean;
  min?: number; max?: number; step?: number; whole?: boolean; accepts?: (next: number) => boolean;
}) {
  const [entry, setEntry] = useState<string>();
  const next = Number(entry);
  const invalid = entry !== undefined && (!entry.trim() || !Number.isFinite(next) || (min !== undefined && next < min)
    || (max !== undefined && next > max) || (whole && !Number.isSafeInteger(next)) || (accepts && !accepts(next)));
  function land() {
    if (entry !== undefined && !invalid && !disabled && next !== value) commit(next);
    setEntry(undefined);
  }
  return <Box component="label" {...stylex.props(s.group)}>
    <Text component="span" size="xs">{label}</Text>
    <Box component="input" type="number" aria-label={label} aria-invalid={!!invalid} disabled={disabled} min={min} max={max}
      step={step ?? 'any'} value={entry ?? Number(value.toFixed(6))} {...stylex.props(s.input, s.number)}
      onChange={e => setEntry(e.currentTarget.value)} onBlur={land} onKeyDown={e => {
        if (e.key === 'Escape') { e.stopPropagation(); setEntry(undefined); }
        if (e.key === 'Enter') { e.preventDefault(); if (!invalid) land(); }
      }} />
    {invalid && <Text component="span" size="xs" role="status">Outside the allowed range</Text>}
  </Box>;
}

/** A custom JSON domain can always be edited through its validator, including when it has no numeric projection. */
function StructuredValue({ value, accepts, edit, disabled }: Pick<Actions, 'edit' | 'disabled'> & { value: TuningJson; accepts: BoundProperty['accepts'] }) {
  const [entry, setEntry] = useState<string>();
  let candidate: TuningJson | undefined;
  try {
    if (entry !== undefined) {
      // SAFETY: JSON.parse without a reviver produces a JSON value, and the property domain checks its shape below.
      const parsed = JSON.parse(entry) as TuningJson;
      if (accepts(parsed)) candidate = parsed;
    }
  } catch { /* Keep the draft until the value parses. */ }
  return <Group gap="tight">
    <Box component="textarea" aria-label="Key value" aria-invalid={entry !== undefined && candidate === undefined}
      disabled={disabled} value={entry ?? JSON.stringify(value)} onChange={e => setEntry(e.currentTarget.value)} {...stylex.props(s.input)} />
    <Button disabled={disabled || candidate === undefined} onClick={() => { if (candidate !== undefined) edit(candidate); setEntry(undefined); }}>Set value</Button>
  </Group>;
}

function KeyValue({ track, value, edit, disabled }: Pick<Actions, 'edit' | 'disabled'> & { track: BoundProperty; value: TuningJson }) {
  if (track.choices?.length) {
    const choices = track.choices;
    return <Box component="select" aria-label={`${track.label} value`} disabled={disabled}
      value={choices.findIndex(v => sameTuningValue(v, value))} onChange={e => edit(choices[Number(e.currentTarget.value)])} {...stylex.props(s.input)}>
      {choices.map((v, i) => <option key={JSON.stringify(v)} value={i}>{showValue(v)}</option>)}
    </Box>;
  }
  if (typeof value === 'number') return <Numeric label={track.unit ? `Value (${track.unit})` : 'Value'} value={value} disabled={disabled}
    min={track.min} max={track.max} step={track.step} accepts={v => track.accepts(v)} commit={edit} />;
  if (value && typeof value === 'object' && 'x' in value && 'y' in value && typeof value.x === 'number' && typeof value.y === 'number') {
    return <Group gap="tight">{(['x', 'y'] as const).map(axis => <Numeric key={axis} label={axis.toUpperCase()} value={Number(value[axis])}
      disabled={disabled} accepts={n => track.accepts({ ...value, [axis]: n })} commit={n => edit({ ...value, [axis]: n })} />)}</Group>;
  }
  return <StructuredValue value={value} accepts={v => track.accepts(v)} edit={edit} disabled={disabled} />;
}

function Passage({ track, run, mark, disabled, edit, seek }: Actions & { track: BoundProperty; run: PropertyRun; mark?: PropertyKey }) {
  function revise(keys: readonly PropertyKey[], changes?: Partial<Pick<PropertyRun, 'before' | 'after' | 'hold'>>) {
    const runs = track.layer.runs.flatMap(r => {
      if (r.id !== run.id) return [r];
      return keys.length ? [{ ...r, ...changes, keys }] : [];
    });
    edit({ ...track.layer, runs });
  }
  const keyIndex = mark ? run.keys.indexOf(mark) : -1;
  return <Stack gap="tight">
    {mark && <Group gap="tight">
      <Numeric label="Key frame" value={track.clock.toFrame(mark.at)} min={track.from} max={track.end - 1} whole step={1} disabled={disabled}
        commit={next => { const moved = retimePropertyKey(track, run.id, keyIndex, next, mark.value); edit(moved.value); seek?.(moved.frame); }} />
      <Button disabled={disabled} onClick={() => revise(run.keys.filter(k => k !== mark))}>Delete key</Button>
      {!track.choices && <Box component="select" aria-label="Interpolation after key" disabled={disabled} value={mark.curve ?? 'linear'}
        onChange={e => {
          const curve = e.currentTarget.value;
          if (curve === 'smooth' || curve === 'linear' || curve === 'hold') revise(run.keys.with(keyIndex, { ...mark, curve }));
        }} {...stylex.props(s.input)}>
        <option value="linear">Linear to next key</option><option value="smooth">Smooth to next key</option><option value="hold">Hold until next key</option>
      </Box>}
    </Group>}
    <Group gap="tight">
      <Numeric key={`${run.id}-in`} label="Ease in (exposures)" value={run.before} min={0} whole step={1} disabled={disabled || !!track.choices}
        commit={before => revise(run.keys, { before })} />
      <Numeric key={`${run.id}-out`} label={track.choices ? 'Release after (exposures)' : 'Return (exposures)'} value={run.after} min={0} whole step={1}
        disabled={disabled || !!run.hold} commit={after => revise(run.keys, { after })} />
    </Group>
    <Box component="label" {...stylex.props(s.group)}><Box component="input" type="checkbox" checked={!!run.hold} disabled={disabled}
      onChange={e => revise(run.keys, { hold: e.currentTarget.checked })} /><Text component="span" size="xs">Hold to cut</Text></Box>
  </Stack>;
}

function PropertyField({ track, frame, disabled, edit, seek }: Actions & { track: BoundProperty }) {
  if (frame < track.from || frame >= track.end) return <Button disabled={!seek} onClick={() => seek?.(track.from)}>Go to appearance</Button>;
  const local = track.clock.toLocal(frame), value = track.sample(frame), shown = track.clock.toFrame(local);
  const run = track.layer.runs.find(r => r.keys[0].at <= local && local <= r.keys[r.keys.length - 1].at);
  const mark = run?.keys.find(k => k.at === local);
  const set = (next: TuningJson, newPassage = false) => edit(track.key(frame, next, newPassage ? null : run?.id)[track.id]);
  return <Stack gap="tight">
    <Text size="xs" c="dimmed">{`Source at f${shown} · ${showValue(track.base(frame))}${track.unit ? ` ${track.unit}` : ''}`}</Text>
    <KeyValue key={`${track.id}-${local}`} track={track} value={value} disabled={disabled} edit={n => set(n)} />
    {!mark && <Group gap="tight"><Button disabled={disabled} onClick={() => set(value)}>Add key at f{shown}</Button>
      {!run && track.layer.runs.length > 0 && <Button disabled={disabled} onClick={() => set(value, true)}>New passage here</Button>}</Group>}
    {run && <Passage key={`${run.id}-${local}`} track={track} run={run} mark={mark} frame={frame} disabled={disabled} edit={edit} seek={seek} />}
    {track.layer.runs.length > 0 && seek && <Box component="select" aria-label={`${track.label} keys`} value={mark?.at ?? ''}
      {...stylex.props(s.input)} onChange={e => { if (e.currentTarget.value) seek(track.clock.toFrame(Number(e.currentTarget.value))); }}>
      <option value="">Go to key…</option>
      {track.layer.runs.flatMap((r, i) => r.keys.map(k => { const f = track.clock.toFrame(k.at); return <option key={k.at} value={k.at} disabled={f >= track.end}>
        {`Passage ${i + 1} · f${f} · ${showValue(k.value)}${f >= track.end ? ' (clipped)' : ''}`}</option>; }))}
    </Box>}
  </Stack>;
}

function ActionField({ strip, actions, label, canAdd }: { strip: BoundAction; actions: Actions; canAdd: boolean; label: (id: string) => string }) {
  const { disabled, edit, frame } = actions, p = strip.placement;
  const { trim, ...untrimmed } = p, full = actionSpanFrames(untrimmed, strip.tailFrames);
  const parked = strip.from + p.at >= strip.end;
  const muted = actionSpanFrames(p, strip.tailFrames) === 0 || p.weight === 0;
  function change<F extends keyof ActionPlacement>(field: F, value: ActionPlacement[F]) { edit({ ...p, [field]: value }); }
  return <Stack gap="tight">
    <Text size="xs" c="dimmed">Moves {strip.writes.map(label).join(', ')}</Text>
    {parked && <Group gap="tight"><Text size="xs" c="dimmed">Starts after the cut</Text>
      <Button disabled={disabled || frame < strip.from || frame >= strip.end} onClick={() => change('at', frame - strip.from)}>Start at f{frame}</Button></Group>}
    {muted && <Text size="xs" c="dimmed">Muted</Text>}
    <Group gap="tight">
      <Numeric label="Start frame" value={strip.from + p.at} min={strip.from} max={strip.end - 1} whole step={1} disabled={disabled} commit={f => change('at', f - strip.from)} />
      <Numeric label="Count" value={p.count} min={0} whole step={1} disabled={disabled} commit={n => change('count', n)} />
      <Numeric label="Frames per cycle" value={p.period} min={1} disabled={disabled} commit={n => change('period', n)} />
      <Numeric label="Size" value={p.size} min={0} disabled={disabled} commit={n => change('size', n)} />
      <Numeric label="Trim after (frames)" value={trim ?? Math.ceil(full)} min={0} whole step={1} disabled={disabled} commit={n => change('trim', n)} />
      {trim !== undefined && <Button disabled={disabled} onClick={() => edit(untrimmed)}>Use full length</Button>}
      <Numeric label="Layer order" value={p.order ?? 0} whole step={1} disabled={disabled} commit={n => change('order', n)} />
      <Numeric label="Weight" value={p.weight ?? 1} min={0} max={1} step={0.05} disabled={disabled} commit={n => change('weight', n)} />
      <Box component="select" aria-label="Combine with lower layers" disabled={disabled} value={p.mode ?? 'add'}
        onChange={e => { const mode = e.currentTarget.value; if (mode === 'add' || mode === 'replace') change('mode', mode); }} {...stylex.props(s.input)}>
        <option value="add" disabled={!canAdd}>Add to lower layers</option><option value="replace">Replace lower layers</option>
      </Box>
    </Group>
  </Stack>;
}

function EventField({ track, edit, frame, disabled, seek }: Actions & { track: BoundEvents }) {
  const { edits, events } = track, at = frame - track.from;
  const [choice, select] = useState<string>(), [recovery, pickRecovery] = useState<string>();
  const parked = track.parked ?? [], waiting = parked.find(e => e.id === recovery) ?? parked[0];
  const free = at >= 0 && frame < track.end && !events.some(e => e.frame === at);
  const limit = waiting && track.bounds?.(waiting.id);
  const canRecover = waiting && !track.locked.has(waiting.id) && free && (!limit || (at >= limit.min && at <= limit.max));
  const selected = events.find(e => e.frame === at) ?? events.find(e => e.id === choice) ?? events[0];
  const locked = !selected || track.locked.has(selected.id), bounds = selected && track.bounds?.(selected.id);
  function add() {
    const used = new Set([...events.map(e => e.id), ...parked.map(e => e.id), ...edits.added?.map(e => e.id) ?? [], ...edits.removed ?? [], ...Object.keys(edits.moves)]);
    let n = 1;
    while (used.has(`event-${n}`)) n++;
    const id = `event-${n}`;
    edit({ ...edits, added: [...edits.added ?? [], { id, frame: at }] }); select(id);
  }
  function erase(id: string) {
    const moves = Object.fromEntries(Object.entries(edits.moves).filter(([name]) => name !== id));
    const changed: EventEdits = edits.added?.some(e => e.id === id)
      ? { ...edits, moves, added: edits.added.filter(e => e.id !== id) }
      : { ...edits, moves, removed: [...edits.removed ?? [], id] };
    edit(changed);
  }
  return <Stack gap="tight">
    {selected && <>
      <Box component="select" aria-label={`${track.label} events`} value={selected.id} {...stylex.props(s.input)}
        onChange={e => { const next = events.find(v => v.id === e.currentTarget.value); if (next) { select(next.id); seek?.(track.from + next.frame); } }}>
        {events.map(e => <option key={e.id} value={e.id}>{`${e.id} · f${track.from + e.frame}${track.locked.has(e.id) ? ' · fixed' : ''}`}</option>)}
      </Box>
      {bounds && <Text size="xs" c="dimmed">Timing range · f{track.from+bounds.min}–{track.from+bounds.max}</Text>}
      <Group gap="tight">
        <Numeric key={selected.id} label="Event frame" value={track.from + selected.frame} min={track.from + (bounds?.min ?? 0)}
          max={bounds ? track.from + bounds.max : track.end - 1} whole step={1} disabled={disabled || locked}
          accepts={f => !events.some(e => e.id !== selected.id && track.from + e.frame === f)}
          commit={f => { const moved = retimeTrackEvent(track, selected.id, f); edit(moved.value); seek?.(moved.frame); }} />
        {!track.fixed && <Button disabled={disabled || locked} onClick={() => erase(selected.id)}>Remove event</Button>}
      </Group>
    </>}
    {!track.fixed && <Button disabled={disabled || !free} onClick={add}>Add event at f{frame}</Button>}
    {waiting && <Group gap="tight">
      <Box component="select" aria-label="Parked events" value={waiting.id} onChange={e => pickRecovery(e.currentTarget.value)} {...stylex.props(s.input)}>
        {parked.map(e => <option key={e.id} value={e.id}>{e.id} · requested f{track.from + e.frame}</option>)}
      </Box>
      <Button disabled={disabled || !canRecover} onClick={() => edit({ ...edits, moves: { ...edits.moves, [waiting.id]: at } })}>Place at f{frame}</Button>
    </Group>}
    {track.missing.length > 0 && <Group gap="tight">
      <Text size="xs" c="dimmed">Unbound edits · {track.missing.join(', ')}</Text>
      <Button disabled={disabled} onClick={() => edit({ ...edits, moves: Object.fromEntries(Object.entries(edits.moves).filter(([id]) => !track.missing.includes(id))) })}>
        Clear unbound edits
      </Button>
    </Group>}
  </Stack>;
}

export function TuningTrackField({ resolved, knob, actions, knobs, select }: {
  resolved: ResolvedTuning<unknown>; knob: TuningKnob; actions: Actions; knobs: readonly TuningKnob[]; select: (id: string) => void;
}) {
  const label = (id: string) => knobs.find(k => k.id === id)?.label ?? id;
  const strip = resolved.actionStrips?.find(t => t.id === knob.id);
  if (strip) return <ActionField strip={strip} actions={actions} label={label}
    canAdd={strip.writes.every(id => resolved.propertyTracks?.find(property => property.id === id)?.additive)} />;
  const events = resolved.eventTracks?.find(t => t.id === knob.id);
  if (events) return <EventField track={events} {...actions} />;
  const track = resolved.propertyTracks?.find(t => t.id === knob.id);
  if (!track) return null;
  return <>
    {track.drivers.length > 0 && <Group gap="tight"><Text size="xs" c="dimmed">Driven by</Text>
      {track.drivers.map(id => <UnstyledButton key={id} {...stylex.props(s.textButton)} onClick={() => select(id)}>{label(id)}</UnstyledButton>)}
    </Group>}
    <PropertyField track={track} {...actions} />
  </>;
}
