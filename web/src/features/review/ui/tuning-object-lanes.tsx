import { Box, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { reviewTimelineFrameAt, reviewTimelineVisibleFrames, reviewTimelineXOf, type ReviewTimelineView } from '#lib/output/review/models/review-timeline-geometry.ts';
import { repeatSpanFrames } from '#lib/platform/tuning/models/move-repeat.ts';
import type { BoundProperty } from '#lib/platform/tuning/models/move-property.ts';
import { retimePropertyKey, retimeTrackEvent } from '#lib/platform/tuning/models/property-retime.ts';
import type { TuningJson, TuningKnob } from '#lib/platform/tuning/models/tuning.ts';
import { colors } from '#web/shared/ui/theme.stylex.ts';
import type { TuningLanesProps } from './tuning-lane-clock.ts';
import { laneStyles as s } from './tuning-lane-styles.ts';
import { tuningTime } from './tuning-time.ts';
import { curveValue, useTuningCurveGesture } from './tuning-curve-gesture.ts';
import { TuningTrackMark } from './tuning-track-mark.tsx';

type Props = {dock: TuningLanesProps; view: ReviewTimelineView};
const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));

function PropertyGraph({track, view, previous}: {track: BoundProperty; view: ReviewTimelineView; previous?: BoundProperty}) {
  const {start: firstVisible, durationInFrames, zoom, width} = view;
  const paths = useMemo(() => {
    const geometry = {start:firstVisible, durationInFrames, zoom, width};
    const channels = track.channels ?? (track.min !== undefined && track.max !== undefined ?
      [{label:track.label,min:track.min,max:track.max,read:(v:TuningJson) => Number(v)}] : []);
    const start = Math.max(track.from, Math.floor(firstVisible)), end = Math.min(track.end-1,Math.ceil(firstVisible+reviewTimelineVisibleFrames(geometry)));
    if (!channels.length || start > end) return [];
    const count = Math.max(1, Math.min(180, end-start));
    const samples = Array.from({length:count+1}, (_,i) => {
      const frame = Math.round(start + i*(end-start)/count), base = track.base(frame);
      return {x:reviewTimelineXOf(geometry,frame),base:previous && frame >= previous.from && frame < previous.end ? previous.sample(frame) : base,final:track.layer.runs.length ? track.sample(frame) : base};
    });
    return channels.map(channel => {
      const trace = (kind:'base'|'final') => samples.map(p => p.x + ',' + (100-100*(channel.read(p[kind])-channel.min)/(channel.max-channel.min))).join(' ');
      return {label:channel.label,base:trace('base'),final:trace('final')};
    });
  }, [firstVisible,durationInFrames,zoom,width,track,previous]);
  if (!paths.length) return null;
  return <svg role="img" aria-label={track.label+' generated and final curves in '+(track.unit ?? 'native units')}
    viewBox={'0 0 '+view.width+' 100'} preserveAspectRatio="none" {...stylex.props(s.curve)}>
    {paths.map((path,i) => <g key={path.label}>
      <title>{path.label}</title>
      <polyline points={path.base} stroke={colors.textMuted} strokeWidth={2} strokeDasharray="4 3" fill="none" vectorEffect="non-scaling-stroke"/>
      <polyline points={path.final} stroke={i ? colors.mark : colors.cream} strokeWidth={1.2} fill="none" vectorEffect="non-scaling-stroke"/>
    </g>)}
  </svg>;
}

export function TuningPropertyRow({dock,view,knob}:Props & {knob:TuningKnob}) {
  const {resolved} = dock, id = knob.id, x = (f:number) => reviewTimelineXOf(view,f);
  const track = resolved.propertyTracks?.find(p => p.id === id), strip = resolved.actionStrips?.find(p => p.id === id);
  const events = resolved.eventTracks?.find(p => p.id === id);
  const start = strip ? strip.from + strip.placement.at : 0;
  const linked = resolved.actionStrips?.filter(action => action.writes.includes(id)) ?? [];
  const curveGesture = useTuningCurveGesture(dock, view, id, track);
  const previous = dock.beforeEdit?.propertyTracks?.find(t => t.id === id);
  return <Box {...stylex.props(s.row)}>
    <Box><UnstyledButton fz="xs" aria-pressed={dock.selected === id} title={knob.label} onClick={() => dock.onSelect(id)}
      {...stylex.props(s.nameText, dock.selected === id && s.toggled)}>{knob.label}</UnstyledButton>
      {previous && <Box fz="xs" {...stylex.props(s.count)}>Dotted · Before edit</Box>}
      {!previous && !!track?.layer.runs.length && <Box fz="xs" {...stylex.props(s.count)}>Dotted · Original motion</Box>}
    </Box>
    <Box {...curveGesture} title={track && 'Drag the curve up or down to change a pose. Drag a point sideways to change its timing.'}
      {...stylex.props(s.track, track && s.propertyGraph)}
      onDoubleClick={e => {
        const f = reviewTimelineFrameAt(view,e.clientX-e.currentTarget.getBoundingClientRect().left);
        if (!track || dock.disabled || f<track.from || f>=track.end) return;
        const values = track.key(f,track.sample(f));
        dock.onBegin(id); dock.onPreview(values,f); dock.onLand(values,id);
      }}>
      {dock.beat && <Box {...stylex.props(s.focusBand,s.span(x(dock.beat.from)+'px',(x(dock.beat.end)-x(dock.beat.from))+'px'))}/>}
      {track?.layer.runs.map(run => {
        const blendStart = Math.max(track.from,track.clock.toFrame(run.keys[0].at-run.before));
        const end = run.hold ? track.end : Math.min(track.end,track.clock.toFrame(run.keys[run.keys.length-1].at+run.after));
        return <Box key={run.id} title="Time affected by this pose" {...stylex.props(s.blendBand,s.span(x(blendStart)+'px',(x(end)-x(blendStart))+'px'))}/>;
      })}
      {track && <PropertyGraph track={track} view={view} previous={previous}/>}
      {linked.map(action => {
        const from = action.from+action.placement.at, width = repeatSpanFrames(action.placement,action.tailFrames);
        return width > 0 && from < action.end && <Box key={action.id} title={action.label} {...stylex.props(s.band,s.span(x(from)+'px',(x(Math.min(action.end,from+width))-x(from))+'px'))}/>;
      })}
      {dock.selected === id && track?.layer.runs.flatMap(run => {
        const first = run.keys[0].at, last = run.keys[run.keys.length-1].at;
        if (track.clock.toFrame(first-run.before) >= track.end) return [];
        return (['before','after'] as const).filter(edge => edge === 'before' || !run.hold).map(edge => {
          const entering = edge === 'before', bound = entering ? first-run.before : last+run.after;
          const frame = clamp(track.clock.toFrame(bound),track.from,track.end-1);
          return <TuningTrackMark key={run.id+edge} dock={dock} view={view} id={id} frame={frame} top={85}
            text={entering ? '〔' : '〕'} label={knob.label+' '+(entering ? 'fade in' : 'return to base')+' · '+tuningTime(frame,resolved.fps)}
            move={desired => {
              const at = clamp(desired,track.from,track.end-1);
              const local = Math.round(track.clock.toLocal(at));
              const length = Math.max(0,entering ? first-local : local-last);
              const value = {...track.layer,runs:track.layer.runs.map(r => r === run ? {...r,[edge]:length} : r)};
              return {frame:track.clock.toFrame(entering ? first-length : last+length),value};
            }}/>;
        });
      })}
      {track?.layer.runs.flatMap(run => run.keys.map((k,i) => {
        const f = track.clock.toFrame(k.at), min = track.min, max = track.max;
        if (f < track.from || f >= track.end) return null;
        const top = typeof k.value === 'number' && min !== undefined && max !== undefined ? 100-100*(k.value-min)/(max-min) : 50;
        return <TuningTrackMark key={run.id+'/'+(k.id ?? i)} dock={dock} id={id} view={view} frame={f} top={clamp(top,10,90)}
          stepFrame={d => track.clock.toFrame(k.at+d)} nudgeValue={typeof k.value === 'number' && min !== undefined && max !== undefined ? (track.step ?? (max-min)/100)/(max-min) : undefined}
          remove={() => ({...track.layer, runs: track.layer.runs.flatMap(r => {
            if (r !== run) return [r];
            const keys = r.keys.filter(key => key !== k);
            return keys.length ? [{...r, keys}] : [];
          })})} text="◆"  label={knob.label+' · '+tuningTime(f,resolved.fps)+' · '+JSON.stringify(k.value)} move={(frame,dy) => {
            let value = k.value;
            if (dy && typeof value === 'number' && min !== undefined && max !== undefined) {
              value = curveValue(value,dy,min,max,track.step);
            }
            return retimePropertyKey(track,run.id,i,frame,value);
          }}/>;
      }))}
      {strip && start < strip.end && <TuningTrackMark dock={dock} view={view} id={id} frame={start}
        end={Math.min(strip.end,start+Math.max(1,repeatSpanFrames(strip.placement,strip.tailFrames)))}
        text={strip.label+' ×'+strip.placement.count} label={strip.label+' · '+tuningTime(start,resolved.fps)} move={desired => {
          const frame = clamp(desired,strip.from,strip.end-1);
          return {frame,value:{...strip.placement,at:frame-strip.from}};
        }}/>}
      {strip && start < strip.end && strip.placement.count > 0 && dock.selected === id && <TuningTrackMark dock={dock} view={view} id={id}
        frame={Math.min(strip.end-1,Math.round(start+strip.placement.count*strip.placement.period))} top={75}
        text="↔" label={strip.label+' · drag to change speed'} move={desired => {
          const period = Math.max(1,(clamp(desired,start+1,strip.end)-start)/strip.placement.count);
          return {frame:Math.min(strip.end-1,Math.round(start+period*strip.placement.count)),value:{...strip.placement,period}};
        }}/>}
      {events?.events.map(e => <TuningTrackMark key={e.id} dock={dock} view={view} id={id} frame={events.from+e.frame}
        text="▾" label={e.id+' · '+tuningTime(events.from+e.frame,resolved.fps)} move={events.locked.has(e.id) ? undefined : f => retimeTrackEvent(events,e.id,f)}/>)}
      {!track && !strip && !events && resolved.lanes.find(l => l.id === id)?.intervals.map(i =>
        <Box key={i.from+'/'+i.end} {...stylex.props(s.band,s.span(x(i.from)+'px',(x(i.end)-x(i.from))+'px'))}/>)}
      <Box {...stylex.props(s.playhead,s.at(x(dock.frame)+'px'))}/>
    </Box>
  </Box>;
}

export function TuningPartLanes({dock,view}:Props) {
  const [open,setOpen] = useState<Record<string,boolean>>({});
  return dock.resolved.objects?.map(object => {
    const expanded = open[object.id] ?? (dock.beat ? false : object.id === dock.groupId);
    const frames = object.properties.flatMap(property => {
      const events = dock.resolved.eventTracks?.find(t => t.id === property.id);
      const strip = dock.resolved.actionStrips?.find(t => t.id === property.id);
      const track = dock.resolved.propertyTracks?.find(t => t.id === property.id);
      return [...events?.events.map(e => e.frame+events.from) ?? [], ...strip && strip.from+strip.placement.at < strip.end ? [strip.from+strip.placement.at] : [],
        ...track?.layer.runs.flatMap(run => run.keys.map(key => track.clock.toFrame(key.at)).filter(f => f < track.end)) ?? []];
    });
    const Icon = expanded ? ChevronDown : ChevronRight;
    return <Box key={object.id}>
      <Box {...stylex.props(s.row)}>
        <UnstyledButton aria-expanded={expanded} fz="sm" onClick={() => setOpen({...open,[object.id]:!expanded})}
          {...stylex.props(s.title)}><Icon size={14}/>{object.label}</UnstyledButton>
        <Box {...stylex.props(s.track)}>{[...new Set(frames)].map(f => <Box key={f} {...stylex.props(s.ghost,s.at(reviewTimelineXOf(view,f)+'px'))}/>)}</Box>
      </Box>
      {expanded && object.properties.map(knob => <TuningPropertyRow key={knob.id} knob={knob} dock={dock} view={view}/>)}
    </Box>;
  });
}
