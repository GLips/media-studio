import { Box, Button, Group, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { ArrowLeftRight, Check, Columns2, PanelLeftClose } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { TuningChange, TuningRoundView, TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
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
  push: { marginInlineStart: 'auto' },
  stage: { flex: '1 1 0', position: 'relative', minHeight: 0, minWidth: 0, overflow: 'hidden', isolation: 'isolate' },
  pane: { position: 'absolute', inset: 0, overflow: 'hidden', backgroundColor: colors.ground, display: 'flex', flexDirection: 'column' },
  invisible: { visibility: 'hidden', pointerEvents: 'none' },
  left: { right: '50%', borderRightStyle: 'solid', borderRightColor: colors.line, borderRightWidth: '1px' },
  right: { left: '50%' },
  clip: (wipe: number) => ({ clipPath: `inset(0 ${(1 - wipe) * 100}% 0 0)`, zIndex: 1 }),
  tag: { position: 'absolute', top: spacing.inset, left: spacing.inset, zIndex: 3, pointerEvents: 'none' },
  rightTag: { left: 'auto', right: spacing.inset },
  pair: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: spacing.gap, paddingBlock: spacing.gap, paddingInline: spacing.inset,
    backgroundColor: colors.panel, borderTopStyle: 'solid', borderTopWidth: '1px', borderTopColor: colors.line },
  latch: { display: 'flex', alignItems: 'center', gap: spacing.tight, padding: spacing.hairline, backgroundColor: colors.ground, borderRadius: radius.control },
  tab: { paddingInline: spacing.gap, height: spacing.row, borderRadius: radius.control, color: colors.dim },
  on: { color: colors.cream, backgroundColor: colors.raised },
  picked: { color: colors.pass },
  tryActive: { backgroundColor: colors.cream, color: colors.ground, borderColor: colors.cream },
  chosen: { borderColor: colors.cream },
  focus: { outlineStyle: { ':focus-visible': 'solid' }, outlineWidth: { ':focus-visible': '1px' }, outlineColor: { ':focus-visible': colors.cream }, outlineOffset: '2px' },
});

type Props = {
  view: TuningRoundView; current: TuningValues; write: (change: TuningChange) => Promise<void>;
  renderPane: (pane: TuningPane) => ReactNode; quality?: (take: TuningTake) => string;
  onViewChange?: (side: TuningPane['side'], take: TuningTake, editable: boolean) => void; hotkeysEnabled?: boolean;
  onSlotsChange?: (takes: readonly TuningTake[]) => void;
  motionEnabled?: boolean; fullFrame?: boolean; reference?: TuningTake;
};
const sides = ['A', 'B'] as const;
/** Two take slots share the host's clock. Browsing is local until Keep or a pair verdict explicitly writes. */
export function TuningCompare({ view, current, write, renderPane, onViewChange, onSlotsChange, quality, hotkeysEnabled = true, motionEnabled = true, fullFrame = false, reference }: Props) {
  const { opened, toggle, side, latch, pair, beginPair, hold, wiping, twoUp, showMode, busy, save, motion,
    selected, shown, split, compareWithCurrent, choose, takes, judgment, winner, failure } = useTuningCompareSession({ view, current, write, onViewChange, onSlotsChange, hotkeysEnabled, motionEnabled, reference });
  const [wipe, moveWipe] = useState(.5);
  let takeNumber = 1;
  while (view.takes.some(take => take.label === `Take ${takeNumber}`)) takeNumber++;
  return <Box {...stylex.props(styles.root)}>
    {!fullFrame && <Box {...stylex.props(styles.bar)}>
      <Button aria-pressed={opened} leftSection={<ArrowLeftRight size={14}/>} onClick={toggle} {...stylex.props(styles.focus, opened && styles.chosen)}>Compare</Button>
      {opened && <>
        {!pair && <Box role="group" aria-label="Viewed take" {...stylex.props(styles.latch)}>{sides.map(s => <UnstyledButton key={s} aria-pressed={side === s} aria-label={`View ${s}`}
          onClick={() => latch(s)} {...stylex.props(styles.tab, side === s && styles.on)}><Text component="span" size="xs" fw={700}>{s}</Text></UnstyledButton>)}</Box>}
        <HotkeyTooltip name="Hold to flip" hotkey="Flip (hold)"><Button aria-label="Flip" onPointerDown={event => {
          event.currentTarget.setPointerCapture(event.pointerId); hold(true);
        }} onPointerUp={() => hold(false)} onLostPointerCapture={() => hold(false)} onKeyDown={event => {
          if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); hold(true); }
        }} onKeyUp={() => hold(false)} onBlur={() => hold(false)}>Flip</Button></HotkeyTooltip>
        {!pair && <><IconButton name="Wipe" active={wiping} onClick={() => showMode('wipe')}><PanelLeftClose size={15}/></IconButton>
        <IconButton name="Side by side" active={twoUp} onClick={() => showMode('two-up')}><Columns2 size={15}/></IconButton></>}
        <Button aria-pressed={pair !== null} onClick={beginPair} {...stylex.props(styles.focus, pair && styles.chosen)}>1 or 2?</Button>
      </>}
      {opened && !pair && selected[side].key !== 'current' && <Button disabled={busy || view.state === 'decided'} onClick={() => void save({ kind: 'land', values: selected[side].values })}>Use this take</Button>}
      <Box {...stylex.props(styles.push)}><TuningCompareKeep values={current} nextName={`Take ${takeNumber}`} keep={take => save({ kind: 'keep', take })} disabled={busy || view.state === 'decided'}/></Box>
    </Box>}
    <Box {...stylex.props(styles.stage)}>
      {sides.map(s => {
        if (s === 'A' && !shown) return null;
        const take = selected[s];
        const pane = { side: s, take, audible: side === s && motion, editable: pair === null && take.key === 'current' };
        const hidden = !split && side !== s;
        return <Box key={s} onPointerDownCapture={() => { if (split) latch(s); }} inert={hidden || undefined} aria-hidden={hidden || undefined} {...stylex.props(styles.pane, hidden && styles.invisible, twoUp && (s === 'A' ? styles.left : styles.right), wiping && s === 'A' && styles.clip(wipe))}>
          {renderPane(pane)}
          {!fullFrame && shown && !wiping && <Box {...stylex.props(styles.tag)}><TuningComparePane pane={pane} quality={quality?.(take) ?? 'Draft'} takes={takes}
            choose={option => choose(s, option)} withCurrent={() => compareWithCurrent(take)} listen={twoUp && motion ? () => latch(s) : undefined} label={pair ? sides.indexOf(s) + 1 : s}/></Box>}
        </Box>;
      })}
      {!fullFrame && wiping && <>{sides.map(s => <Box key={s} {...stylex.props(styles.tag, s === 'B' && styles.rightTag)}><TuningComparePane
        pane={{ side: s, take: selected[s], audible: motion && s === side, editable: false }} quality={quality?.(selected[s]) ?? 'Draft'} takes={takes}
        choose={option => choose(s, option)} withCurrent={() => compareWithCurrent(selected[s])} listen={motion ? () => latch(s) : undefined}/></Box>)}
        <TuningCompareWipe position={wipe} move={moveWipe}/></>}
    </Box>
    {!fullFrame && pair && <Box {...stylex.props(styles.pair)}>
      {sides.map(s => <Button key={s} aria-label={`Try ${s === 'A' ? 1 : 2}`} aria-pressed={side === s} onClick={() => latch(s)} leftSection={winner === s ? <Check size={14}/> : undefined} {...stylex.props(styles.focus, side === s && styles.tryActive)}>Try {s === 'A' ? 1 : 2} · {pair[s].label}</Button>)}
      <Box {...stylex.props(styles.push)}>{judgment && <Text role="status" {...stylex.props(winner && styles.picked)}>{judgment}</Text>}</Box>
      <Button disabled={busy || view.state === 'decided' || judgment !== null} onClick={() => void save({ kind: 'pair', a: pair.A, b: pair.B, answer: 'indistinguishable' })}>Can’t tell</Button>
      <Button disabled={busy || view.state === 'decided' || judgment !== null} leftSection={<Check size={14}/>} onClick={() => void save({ kind: 'pair', a: pair.A, b: pair.B, answer: side === 'A' ? 'a' : 'b' })}>Use this take</Button>
    </Box>}
    {failure && <Group gap="gap" role="alert"><Text c={colors.danger}>{failure.reason}</Text><Button disabled={busy || view.state === 'decided'} onClick={() => void save(failure.change)}>Retry</Button></Group>}
  </Box>;
}
