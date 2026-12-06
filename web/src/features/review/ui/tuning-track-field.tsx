import { Box, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useState, type ReactNode } from 'react';
import type { BoundAction } from '#lib/platform/tuning/models/move-repeat.ts';
import type { BoundEvents, EventEdits } from '#lib/platform/tuning/models/move-cue.ts';
import { retimeTrackEvent } from '#lib/platform/tuning/models/property-retime.ts';
import type { BoundProperty } from '#lib/platform/tuning/models/move-property.ts';
import type { ResolvedTuning, TuningJson, TuningKnob } from '#lib/platform/tuning/models/tuning.ts';
import { sameTuningValue } from '#lib/platform/tuning/models/tuning-values.ts';
import { tuningKeyFeedback } from './tuning-key-feedback.ts';
import { TuningScalarField } from './tuning-scalar-field.tsx';
import { tuningTime } from './tuning-time.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

type Actions = { fps: number; disabled: boolean; frame: number; seek?: (frame: number) => void; edit: (value: TuningJson) => void;
  begin: () => void; preview: (value: TuningJson, frame: number) => void; land: (value: TuningJson) => void; cancel: () => void;
};
function showValue(value: TuningJson, track?: BoundProperty) {
  const unit = track?.unit ? ' ' + track.unit : '';
  if (typeof value === 'number') return Number(value.toFixed(3)) + unit;
  if (typeof value === 'object' && value && track?.channels?.length) {
    return track.channels.map(c => `${c.label} ${Number(c.read(value).toFixed(1))}`).join(', ') + unit;
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function Button({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return <UnstyledButton type="button" disabled={disabled} {...stylex.props(s.button)} onClick={onClick}>{children}</UnstyledButton>;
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
    <Box component="textarea" aria-label="Pose value" aria-invalid={entry !== undefined && candidate === undefined}
      disabled={disabled} value={entry ?? JSON.stringify(value)} onChange={e => setEntry(e.currentTarget.value)} {...stylex.props(s.input)} />
    <Button disabled={disabled || candidate === undefined} onClick={() => { if (candidate !== undefined) edit(candidate); setEntry(undefined); }}>Set value</Button>
  </Group>;
}

function PropertyField({ track, frame, disabled, edit, seek, fps, begin, preview, land, cancel }: Actions & { track: BoundProperty }) {
  if (frame < track.from || frame >= track.end) return <Button disabled={!seek} onClick={() => seek?.(track.from)}>Go to appearance</Button>;
  const local = track.clock.toLocal(frame), value = track.sample(frame), shown = track.clock.toFrame(local);
  const run = track.layer.runs.find(r => r.keys.some(k => k.at === local));
  const pose = (next: TuningJson) => track.key(frame, next, run?.id)[track.id];
  const hasHandle = !!track.grip(frame), { choices, min, max } = track;
  let field;
  if (typeof value === 'number' && min !== undefined && max !== undefined) {
    field = <>
      <Box {...stylex.props(s.scalar)}>
        <TuningScalarField label={track.label} value={value} min={min} max={max} step={track.step}
          display={showValue(value, track)} disabled={disabled} accepts={next => track.accepts(next)} begin={begin} cancel={cancel}
          preview={next => preview(pose(next), shown)} land={next => land(pose(next))}/>
        <Text component="output" size="sm">{showValue(value, track)}</Text>
      </Box>
      <Text size="xs" c="dimmed">Drag the curve up or down to pose this moment. Drag a point sideways to change when it lands.</Text>
    </>;
  } else if (choices?.length) {
    field = <Box component="select" aria-label={track.label} disabled={disabled}
      value={choices.findIndex(v => sameTuningValue(v, value))} onChange={e => edit(pose(choices[Number(e.currentTarget.value)]))} {...stylex.props(s.input)}>
      {choices.map((v, i) => <option key={JSON.stringify(v)} value={i}>{showValue(v)}</option>)}
    </Box>;
  } else if (!hasHandle) {
    field = <StructuredValue value={value} accepts={next => track.accepts(next)} edit={next => edit(pose(next))} disabled={disabled}/>;
  }
  return <Stack gap="gap">
    {field}
    {hasHandle && <Text size="xs" c="dimmed">Use Show targets to drag {track.label.toLowerCase()} in the picture.</Text>}
    {run && <Text size="xs" role="status">{tuningKeyFeedback(track, run, shown, fps)}</Text>}
  </Stack>;
}

function ActionField({ strip, actions }: { strip: BoundAction; actions: Actions }) {
  const { disabled, edit, frame } = actions, p = strip.placement;
  return <Stack gap="gap">
    <Group gap="tight">
      <Button disabled={disabled || p.count === 0} onClick={() => edit(strip.withCount(p.count-1))}>One fewer</Button>
      <Text component="output" size="sm" aria-label="Repeat count">{p.count} {p.count === 1 ? 'time' : 'times'}</Text>
      <Button disabled={disabled} onClick={() => edit(strip.withCount(p.count+1))}>One more</Button>
    </Group>
    {strip.from + p.at >= strip.end && <Group gap="tight"><Text size="xs">Starts after the cut</Text>
      <Button disabled={disabled || frame < strip.from || frame >= strip.end} onClick={() => edit({...p, at:frame-strip.from})}>Start here</Button></Group>}
  </Stack>;
}

function EventField({ track, edit, frame, disabled, seek, fps, begin, preview, land, cancel }: Actions & { track: BoundEvents }) {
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
  const origin = track.relativeTo ?? 0;
  const min = track.from + (bounds?.min ?? 0) - origin, max = track.from + (bounds?.max ?? track.end-track.from-1) - origin;
  const time = selected && track.from+selected.frame-origin, pinned = selected && Object.hasOwn(edits.moves,selected.id);
  const driver = !pinned && track.driver;
  const amountText = driver ? [Number(driver.value.toFixed(3)), driver.unit].filter(Boolean).join(' ') : '';
  function withAmount(amount: number) {
    // Browser range inputs round fractional steps such as 1/30 s. Store the exact authored grid point.
    const step = track.driver?.step, low = track.driver?.min ?? 0;
    return { ...edits, amount: step ? low + Math.round((amount - low) / step) * step : amount };
  }
  function move(f: number) { return retimeTrackEvent(track, selected.id, origin+f); }
  return <Stack gap="gap">
    {selected && <>
      {events.length > 1 && <Box component="select" aria-label={`${track.label} events`} value={selected.id} {...stylex.props(s.input)}
        onChange={e => { const next = events.find(v => v.id === e.currentTarget.value); if (next) { select(next.id); seek?.(track.from + next.frame); } }}>
        {events.map(e => <option key={e.id} value={e.id}>{`${e.id} · ${tuningTime(track.from+e.frame, fps)}${track.locked.has(e.id) ? ' · fixed' : ''}`}</option>)}
      </Box>}
      <Box {...stylex.props(s.scalar)}>
        {driver ? <TuningScalarField label={track.label} display={amountText} value={driver.value} min={driver.min} max={driver.max}
          step={driver.step} disabled={disabled || locked} begin={begin} cancel={cancel}
          preview={value => preview(withAmount(value), frame)} land={value => land(withAmount(value))}/> :
        <TuningScalarField label={track.label} display={tuningTime(time, fps)} value={time} min={min} max={max} step={1}
          disabled={disabled || locked} begin={begin} cancel={cancel} preview={next => {
            const moved = move(next);
            preview(moved.value, moved.frame);
          }} land={next => land(move(next).value)}/>}
        <Text component="output" size="sm">{driver ? amountText : tuningTime(time, fps)}</Text>
      </Box>
      <Group gap="tight">
        {track.fixed && !locked && <>
          <Text size="xs" c="dimmed">{pinned
            ? `${track.relativeTo === undefined ? track.label : 'End of ' + track.label.toLowerCase()} pinned at ${tuningTime(track.from+selected.frame,fps)}`
            : 'Follows the motion'}</Text>
          <Button disabled={disabled} onClick={() => {
            const moves = pinned ? Object.fromEntries(Object.entries(edits.moves).filter(([id]) => id !== selected.id))
              : {...edits.moves, [selected.id]:selected.frame};
            edit({...edits, moves});
          }}>{pinned ? 'Follow the motion' : 'Keep this time'}</Button>
        </>}
        {!track.fixed && <Button disabled={disabled || locked} onClick={() => erase(selected.id)}>Remove event</Button>}
      </Group>
    </>}
    {!track.fixed && <Button disabled={disabled || !free} onClick={add}>Add event at {tuningTime(frame,fps)}</Button>}
    {waiting && <Group gap="tight">
      <Box component="select" aria-label="Parked events" value={waiting.id} onChange={e => pickRecovery(e.currentTarget.value)} {...stylex.props(s.input)}>
        {parked.map(e => <option key={e.id} value={e.id}>{e.id} · requested {tuningTime(track.from + e.frame,fps)}</option>)}
      </Box>
      <Button disabled={disabled || !canRecover} onClick={() => edit({ ...edits, moves: { ...edits.moves, [waiting.id]: at } })}>Place at {tuningTime(frame,fps)}</Button>
    </Group>}
    {track.missing.length > 0 && <Group gap="tight">
      <Text size="xs" c="dimmed">Unbound edits · {track.missing.join(', ')}</Text>
      <Button disabled={disabled} onClick={() => edit({ ...edits, moves: Object.fromEntries(Object.entries(edits.moves).filter(([id]) => !track.missing.includes(id))) })}>
        Clear unbound edits
      </Button>
    </Group>}
  </Stack>;
}

export function TuningTrackField({ resolved, knob, actions }: {
  resolved: ResolvedTuning<unknown>; knob: TuningKnob; actions: Actions;
}) {
  const strip = resolved.actionStrips?.find(t => t.id === knob.id);
  if (strip) return <ActionField strip={strip} actions={actions}/>;
  const events = resolved.eventTracks?.find(t => t.id === knob.id);
  if (events) return <EventField track={events} {...actions} />;
  const track = resolved.propertyTracks?.find(t => t.id === knob.id);
  return track && <PropertyField track={track} {...actions}/>;
}
