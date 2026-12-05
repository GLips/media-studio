import { createElement, type ComponentType, type ReactNode } from 'react';
import type { TuningJson, TuningKnob } from '../models/tuning.ts';

type Field<T> = { value: T; disabled: boolean; label: string; land: (value: T) => void };
const mark = Symbol('tuning grip mark');
const field = Symbol('tuning field');
type BrowserKnob = TuningKnob & {
  [mark]?: (value: TuningJson) => ReactNode;
  [field]?: (props: Field<TuningJson>) => ReactNode;
};

/** Attach an accessible project component. The host supplies the viewed value and owns the landing.
 * The optional grip mark draws the value inside the viewer's keyboard and pointer gesture surface. */
export function withTuningField<T extends TuningJson>(
  knob: TuningKnob<T>, component: ComponentType<Field<T>>, gripMark?: ComponentType<{ value: T }>,
) {
  return {
    ...knob,
    [mark](value: TuningJson) {
      return gripMark && knob.editor.validate(value) ? createElement(gripMark, { value }) : null;
    },
    [field](props: Field<TuningJson>) {
      if (!knob.editor.validate(props.value)) throw new Error(`Invalid field value for ${knob.id}`);
      return createElement(component, { ...props, value: props.value });
    },
  };
}

/** Resolve the browser-only field on an authored knob. */
export const tuningFieldOf = (knob: BrowserKnob) => knob[field];

/** Draw a project mark inside the host's focusable gesture surface. */
export function tuningGripMarkOf(knob: BrowserKnob, value: TuningJson) {
  return knob[mark]?.(value);
}
