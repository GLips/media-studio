import { Box, ColorPicker, ColorSwatch, Group, Text, UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useRef } from 'react';
import { tuningColor } from '#lib/platform/tuning/models/color-knob.ts';
import type { TuningKnob } from '#lib/platform/tuning/models/tuning.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

type ColorProps = {
  knob: TuningKnob; value: string; disabled: boolean; begin: () => void; cancel: () => void;
  preview: (value: string) => void; land: (value: string) => void; edit: (value: string) => void;
};
export function TuningColorField({ knob, value, disabled, begin, preview, land, edit, cancel }: ColorProps) {
  const grab = useRef<{ initial: string; cancel: () => void } | null>(null);
  const discarded = useRef(false);
  useEffect(() => () => { discarded.current = true; grab.current?.cancel(); }, []);
  const swatches = knob.editor.swatches ?? [], color = tuningColor(value, swatches);
  const selected = swatches.find(entry => (entry.value ?? entry.color) === value);
  function change(next: string) {
    if (disabled || discarded.current || !knob.editor.validate(next)) return;
    if (grab.current === null) { grab.current = { initial: value, cancel }; begin(); }
    preview(next);
  }
  function end(next: string) {
    if (disabled || discarded.current || !knob.editor.validate(next)) return;
    const initial = grab.current?.initial;
    grab.current = null;
    if (initial === undefined) { if (color.toLowerCase() !== next.toLowerCase()) edit(next); return; }
    if (tuningColor(initial, swatches).toLowerCase() === next.toLowerCase()) cancel();
    else land(next);
  }
  function abandon() {
    discarded.current = true;
    grab.current?.cancel();
    grab.current = null;
  }
  return <Box onPointerDownCapture={() => { discarded.current = false; }} onPointerCancel={abandon}
    onKeyDownCapture={e => {
      if (e.key === 'Escape' && grab.current) { e.stopPropagation(); abandon(); }
      if (e.key.startsWith('Arrow')) discarded.current = false;
    }}
    onKeyDown={e => { if (e.key.startsWith('Arrow')) e.stopPropagation(); }}>
    <Group gap="gap" mb="xs">
      <ColorSwatch color={color} size={20} />
      <Text size="sm" {...stylex.props(s.readout)}>{selected?.label ?? color}{selected ? ` · ${color}` : ''}</Text>
    </Group>
    {!disabled && <ColorPicker aria-label={knob.label} format="hex" fullWidth size="sm" value={color}
      saturationLabel={`${knob.label} saturation and brightness`} hueLabel={`${knob.label} hue`}
      onChange={change} onChangeEnd={end} />}
    {swatches.length > 0 && <Group gap="tight" mt="xs" role="group" aria-label={`${knob.label} swatches`}>
      {swatches.map(swatch => <UnstyledButton key={swatch.value ?? swatch.color} disabled={disabled}
        aria-pressed={(swatch.value ?? swatch.color) === value} {...stylex.props(s.textButton)}
        onClick={() => edit(swatch.value ?? swatch.color)}><ColorSwatch color={swatch.color} size={14} />{swatch.label}</UnstyledButton>)}
    </Group>}
  </Box>;
}
