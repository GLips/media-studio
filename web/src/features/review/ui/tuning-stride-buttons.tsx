import { UnstyledButton } from '@mantine/core';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useEffectEvent, useRef } from 'react';
import type { TuningStrideStep } from './tuning-stride-controls.ts';
import { tuningStyles as s } from './tuning-viewer-styles.ts';

type Props = {
  steps: readonly TuningStrideStep[];
  audition: (step: TuningStrideStep) => void;
  accept: (step: TuningStrideStep) => void;
  cancel: () => void;
};
type Press = { id: number; bounds: DOMRect; timer: number; trying: boolean; step: TuningStrideStep };

/** Keep the original hit box while the candidate marker moves. A slide off the button discards a held audition. */
export function TuningStrideButtons({ steps, audition, accept, cancel }: Props) {
  const press = useRef<Press | null>(null);
  const cancelled = useRef(false);
  function release() {
    const held = press.current;
    if (held) window.clearTimeout(held.timer);
    press.current = null;
    return held;
  }
  const discard = useEffectEvent(() => {
    if (release()?.trying) cancel();
  });
  useEffect(() => {
    const blur = () => discard();
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('blur', blur); blur(); };
  }, []);
  return <>{steps.map(step => <UnstyledButton key={step.kind} disabled={step.disabled} {...stylex.props(s.button, s.strideButton)}
    title={step.disabled ? step.label : 'Hold to preview · release outside to cancel'}
    onPointerDown={event => {
      if (event.button !== 0 || press.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const timer = window.setTimeout(() => {
        if (press.current) { press.current.trying = true; audition(press.current.step); }
      }, 220);
      press.current = { id: event.pointerId, bounds: event.currentTarget.getBoundingClientRect(), timer, trying: false, step };
    }}
    onPointerUp={event => {
      if (event.pointerId !== press.current?.id) return;
      const held = release();
      if (!held) return;
      const { left, right, top, bottom } = held.bounds;
      if (event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom) accept(held.step);
      else if (held.trying) cancel();
    }}
    onKeyDownCapture={event => {
      if (event.key === 'Escape' && press.current) {
        event.stopPropagation(); cancelled.current = true;
        if (release()?.trying) cancel();
      }
    }}
    onKeyUpCapture={event => { if (event.key === 'Escape' && cancelled.current) { event.stopPropagation(); cancelled.current = false; } }}
    onPointerCancel={() => { if (release()?.trying) cancel(); }}
    onLostPointerCapture={() => { if (release()?.trying) cancel(); }}
    onClick={event => { if (event.detail === 0) accept(step); }}>{step.label}</UnstyledButton>)}</>;
}
