import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerStudioKey, studioHotkeyBindings, type StudioKeyOptions } from './studio-keymap-registry.ts';

/** The gate runs in Node. The real TanStack managers receive DOM events on this document, with the focused control supplied separately. */
class Control {
  readonly readOnly = false;
  readonly type: string;
  constructor(type: string) { this.type = type; }
  closest(selector: string): Control | null { return this.type === 'select' && selector === 'select' ? this : null; }
}
class Field extends Control {}
class TextArea extends Control {}
class KeyDocument extends EventTarget {
  activeElement = new Control('button');
  querySelector() { return null; }
  focus(control: Control) {
    this.dispatchEvent(new Event('focusout'));
    this.activeElement = control;
  }
  press(key: string, code: string, altKey = false) {
    const data = { key, code, altKey, ctrlKey: false, shiftKey: false, metaKey: false };
    const down = Object.assign(new Event('keydown', { cancelable: true }), data);
    // Node clears currentTarget between listeners; browsers keep it on document for each one.
    Object.defineProperty(down, 'currentTarget', { value: this });
    this.dispatchEvent(down);
    this.dispatchEvent(Object.assign(new Event('keyup'), data));
    return down.defaultPrevented;
  }
}

test('the focused control, the active Escape mode and an uninterrupted sequence each claim one action', t => {
  const doc = new KeyDocument();
  const globals = { window: new EventTarget(), document: doc, Element: Control, HTMLElement: Control, HTMLInputElement: Field, HTMLTextAreaElement: TextArea };
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => { for (const name of Object.keys(globals)) Reflect.deleteProperty(globalThis, name); });
  const calls: string[] = [];
  const key = (hotkey: 'Space' | 'L' | 'Alt+I' | 'Escape', name: string, options?: StudioKeyOptions) =>
    registerStudioKey(() => ({ hotkey, callback: () => calls.push(name), options }));
  const play = key('Space', 'play'), shuttle = key('L', 'shuttle'), mark = key('Alt+I', 'clear in');
  const go = registerStudioKey(() => ({ sequence: ['G', 'L'], callback: () => calls.push('library') }));
  assert.ok(doc.press(' ', 'Space'));
  const check = new Field('checkbox'), field = new TextArea('textarea');
  doc.focus(check);
  assert.ok(doc.press(' ', 'Space'));
  assert.ok(doc.press('Dead', 'KeyI', true));
  doc.focus(field);
  assert.equal(doc.press(' ', 'Space'), false);
  doc.press('g', 'KeyG');
  doc.focus(check);
  doc.press('l', 'KeyL');
  doc.press('g', 'KeyG');
  doc.press('l', 'KeyL');
  assert.deepEqual(calls.splice(0), ['play', 'play', 'clear in', 'shuttle', 'library']);

  const page = key('Escape', 'page');
  const mode = key('Escape', 'mode', { escapeLayer: 'mode' });
  doc.focus(new Control('select'));
  assert.equal(doc.press('Escape', 'Escape'), false);
  assert.equal(doc.press(' ', 'Space'), false);
  doc.focus(check);
  const drag = key('Escape', 'drag', { escapeLayer: 'gesture' });
  doc.press('Escape', 'Escape');
  drag();
  doc.press('Escape', 'Escape');
  mode();
  doc.press('Escape', 'Escape');
  assert.deepEqual(calls, ['drag', 'mode', 'page']);
  for (const remove of [play, shuttle, mark, go, page]) remove();
  assert.equal(studioHotkeyBindings().length, 0);
});
