import { Box, Button, Group, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { ArrowLeftRight, Columns2, Crosshair, PanelLeftClose } from 'lucide-react';
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState, type Ref, type ReactNode } from 'react';
import type { TuningChange, TuningKnob, TuningRoundView, TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { IconButton } from '#web/shared/ui/icon-button.tsx';
import { colors, radius, spacing } from '#web/shared/ui/theme.stylex.ts';
import { useTuningCompareSession } from './tuning-compare-session.ts';
import { HotkeyTooltip } from '#web/shared/ui/hotkey-tooltip.tsx';
import { TuningCompareKeep } from './tuning-compare-keep.tsx';
import { TuningComparePane, type TuningPane } from './tuning-compare-pane.tsx';
import { TuningCompareWipe } from './tuning-compare-wipe.tsx';

const styles = stylex.create({
  root: { display: 'flex', flexDirection: 'column', flex: '1 1 0', minHeight: 0, minWidth: 0, height: '100%', backgroundColor: colors.ground },
  bar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: spacing.gap, paddingBlock: spacing.tight, paddingInline: spacing.inset,
    backgroundColor: colors.panel, borderBottomStyle: 'solid', borderBottomColor: colors.line, borderBottomWidth: '1px' },
  strip: { display: 'flex', alignItems: 'stretch', gap: spacing.gap, overflowX: 'auto', padding: spacing.gap, backgroundColor: colors.panel },
  tile: { width: 'clamp(144px, 16vw, 220px)', borderStyle: 'solid', borderWidth: '1px', borderColor: colors.line, flexShrink: 0, display: 'grid', gap: spacing.tight, padding: spacing.tight, borderRadius: radius.control, backgroundColor: colors.ground },
  ratio: (ratio: number) => ({ aspectRatio: String(ratio) }),
  shortlisted: { borderColor: colors.mark },
  tileButton: { display: 'block', width: '100%' },
  preview: { position: 'relative', width: '100%', overflow: 'hidden', pointerEvents: 'none', backgroundColor: colors.screen },
  actions: { display: 'flex', gap: spacing.tight, pointerEvents: 'auto', alignItems: 'center' },
  stage: { flex: '1 1 0', position: 'relative', minHeight: 0, minWidth: 0, overflow: 'hidden', isolation: 'isolate' },
  pane: { position: 'absolute', inset: 0, overflow: 'hidden', backgroundColor: colors.ground, display: 'flex', flexDirection: 'column' },
  left: { right: '50%', borderRightStyle: 'solid', borderRightColor: colors.line, borderRightWidth: '1px' },
  right: { left: '50%' },
  clip: (wipe: number) => ({ clipPath: `inset(0 ${(1 - wipe) * 100}% 0 0)`, zIndex: 1 }),
  tag: { position: 'absolute', top: spacing.inset, left: spacing.inset, zIndex: 3, pointerEvents: 'none' },
  rightTag: { left: 'auto', right: spacing.inset },
  latch: { display: 'flex', alignItems: 'center', gap: spacing.tight, padding: spacing.hairline, backgroundColor: colors.ground, borderRadius: radius.control },
  tab: { paddingInline: spacing.gap, height: spacing.row, borderRadius: radius.control, color: colors.dim },
  on: { color: colors.cream, backgroundColor: colors.raised },

});

type Props = {
  controlComparison?: Ref<(knob: TuningKnob) => void>;
  matchesEvidence: (take: TuningTake) => boolean;
  sheet: { timeFor: (take: TuningTake, frame: number) => string; cue: number; ratio: number; frameFor: (take: TuningTake, cue: number) => number; render: (take: TuningTake, frame: number) => ReactNode }; targetsVisible: boolean; onTargets: () => void; onJudging: (value: boolean, audition?: TuningKnob) => void;
  view: TuningRoundView; current: TuningValues; write: (change: TuningChange) => Promise<void>;
  renderPane: (pane: TuningPane, peer?: TuningPane, follower?: boolean) => ReactNode; quality?: (take: TuningTake) => string;
  onViewChange?: (side: TuningPane['side'], take: TuningTake, editable: boolean) => void; hotkeysEnabled?: boolean;
  onSlotsChange?: (takes: readonly TuningTake[]) => void;
  motionEnabled?: boolean; fullFrame?: boolean; reference?: TuningTake;
};
const sides = ['A', 'B'] as const;
/** Two take slots share the host's clock. Browsing is local until Keep or a pair verdict explicitly writes. */
export function TuningCompare({ controlComparison, matchesEvidence, sheet, targetsVisible, onTargets, onJudging, view, current, write, renderPane, onViewChange, onSlotsChange, quality, hotkeysEnabled = true, motionEnabled = true, fullFrame = false, reference }: Props) {
  const { opened, toggle, compareControl, side, latch, hold, wiping, twoUp, showMode, busy, save, motion,
    selected, presented, peek, preview, shown, split, compareWithCurrent, choose, takes, failure } = useTuningCompareSession({ view, current, write, onViewChange, onSlotsChange, hotkeysEnabled, motionEnabled, reference });
  const [wipe, moveWipe] = useState(.5);
  const [sheetCue, setSheetCue] = useState(sheet.cue);
  const audition = useRef<TuningKnob | undefined>(undefined);
  useImperativeHandle(controlComparison, () => knob => {
    if (opened) onJudging(true, knob);
    else audition.current = knob;
    setSheetCue(sheet.cue);
    compareControl(knob);
  });
  const notify = useEffectEvent(onJudging);
  useEffect(() => { notify(opened, audition.current); audition.current = undefined; }, [opened]);
  const disabled = busy || view.state === 'decided';
  let takeNumber = 1;
  while (view.takes.some(take => take.label === `Take ${takeNumber}`)) takeNumber++;
  function takeAction(take: TuningTake, s: 'A' | 'B') {
    if (!matchesEvidence(take)) return null;
    const comparing = !preview && selected.A.key !== selected.B.key && matchesEvidence(selected.A) && matchesEvidence(selected.B);
    const keep = take.key === 'current' && <TuningCompareKeep values={take.values} nextName={`Take ${takeNumber}`} keep={t => save({ kind: 'keep', take: t })} disabled={disabled}/>;
    const chooseTake = () => save(comparing
      ? { kind: 'pair', a: selected.A, b: selected.B, answer: s === 'A' ? 'a' : 'b' }
      : { kind: 'land', values: take.values });
    return <>{keep}{(!keep || (split && comparing)) && <Button disabled={disabled} onClick={() => void chooseTake()}>Use {take.label}</Button>}</>;
  }
  function paneTag(s: 'A' | 'B') {
    const take = presented[s];
    return <Box {...stylex.props(styles.actions)}><TuningComparePane pane={{side:s,take,audible:motion && side === s,editable:false}}
      quality={quality?.(take) ?? 'Draft'} takes={takes} choose={t => choose(s,t)} withCurrent={() => compareWithCurrent(take)}
      listen={split && motion ? () => latch(s) : undefined}/>{takeAction(take,s)}</Box>;
  }
  return <Box {...stylex.props(styles.root)}>
    {!fullFrame && <Box {...stylex.props(styles.bar)}>
      {!opened && <Button aria-expanded={targetsVisible} leftSection={<Crosshair size={14}/>} onClick={onTargets}>{targetsVisible ? 'Hide targets' : 'Show targets'}</Button>}
      <Button aria-expanded={opened} leftSection={<ArrowLeftRight size={14}/>} onClick={() => { setSheetCue(sheet.cue); toggle(); }}>{opened ? 'Close takes' : 'Show takes'}</Button>
      {opened && <>
        {!split && <Box role="group" aria-label="Viewed take" {...stylex.props(styles.latch)}>{sides.map(s => <UnstyledButton key={s} aria-pressed={side === s} aria-label={`View ${selected[s].label} in ${s}`}
          onClick={() => latch(s)} {...stylex.props(styles.tab, side === s && styles.on)}>{s} · {selected[s].label}</UnstyledButton>)}</Box>}
        <HotkeyTooltip name="Hold to flip" hotkey="Flip (hold)"><Button aria-label="Hold to compare takes" onPointerDown={event => {
          event.currentTarget.setPointerCapture(event.pointerId); hold(true);
        }} onPointerUp={() => hold(false)} onLostPointerCapture={() => hold(false)} onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); hold(true); }
        }} onKeyUp={event => { if (event.key === 'Enter') hold(false); }} onBlur={() => hold(false)}>Hold to compare</Button></HotkeyTooltip>
        <IconButton name="Wipe" active={wiping} onClick={() => showMode('wipe')}><PanelLeftClose size={15}/></IconButton>
        <IconButton name="Side by side" active={twoUp} onClick={() => showMode('two-up')}><Columns2 size={15}/></IconButton>
        <Button disabled={disabled || !!preview || selected.A.key === selected.B.key || !matchesEvidence(selected.A) || !matchesEvidence(selected.B)} onClick={() => void save({kind:'pair',a:selected.A,b:selected.B,answer:'indistinguishable'})}>No preference</Button>
      </>}
    </Box>}
    <Box {...stylex.props(styles.stage)}>
      {sides.map(s => {
        if (!split && side !== s) return null;
        const take = presented[s];
        return <Box key={s} onPointerDownCapture={() => { if (split) latch(s); }} {...stylex.props(styles.pane, twoUp && (s === 'A' ? styles.left : styles.right), wiping && s === 'A' && styles.clip(wipe))}>
          {renderPane({side:s,take,audible:side === s && motion,editable:!shown && take.key === 'current'},
            split && s === 'B' ? {side:'A',take:presented.A,audible:side === 'A' && motion,editable:false} : undefined, split && s === 'A')}
          {!fullFrame && shown && !wiping && <Box {...stylex.props(styles.tag)}>{paneTag(s)}</Box>}
        </Box>;
      })}
      {!fullFrame && wiping && <>{sides.map(s => <Box key={s} {...stylex.props(styles.tag, s === 'B' && styles.rightTag)}>{paneTag(s)}</Box>)}
        <TuningCompareWipe position={wipe} move={moveWipe}/></>}
    </Box>
    {opened && !fullFrame && <Box component="section" aria-label="Takes at this cue" {...stylex.props(styles.strip)}>
      {takes.map(take => {
        const frame = sheet.frameFor(take,sheetCue);
        return <Box key={take.key} {...stylex.props(styles.tile, sides.some(slot => selected[slot].key === take.key) && styles.shortlisted)}>
          <UnstyledButton aria-label={`Preview ${take.label} at ${sheet.timeFor(take,frame)}`}
            onPointerEnter={() => peek(take.key)} onPointerLeave={() => peek(undefined)}
            onFocus={() => peek(take.key)} onBlur={() => peek(undefined)}
            onClick={() => { choose(side,take); if (split) showMode(twoUp ? 'two-up' : 'wipe'); }}
            {...stylex.props(styles.tileButton)}>
            <Box inert aria-hidden {...stylex.props(styles.preview, styles.ratio(sheet.ratio))}>{sheet.render(take,frame)}</Box>
          </UnstyledButton>
          <Group justify="space-between" gap="tight"><Text fw={600} size="xs">{take.label}</Text><Text size="xs">{sheet.timeFor(take,frame)}</Text></Group>
          <Group gap="tight">{sides.map(slot => <UnstyledButton key={slot} aria-label={`Compare ${take.label} in ${slot}`} aria-pressed={selected[slot].key === take.key}
            {...stylex.props(styles.tab, selected[slot].key === take.key && styles.on)} onClick={() => { choose(slot,take); if (!twoUp) showMode('two-up'); }}>{selected[slot].key === take.key ? `In ${slot}` : `Show in ${slot}`}</UnstyledButton>)}</Group>
        </Box>;
      })}
    </Box>}
    {failure && <Group gap="gap" role="alert"><Text c={colors.danger}>{failure.reason}</Text><Button disabled={busy || view.state === 'decided'} onClick={() => void save(failure.change)}>Retry</Button></Group>}
  </Box>;
}
