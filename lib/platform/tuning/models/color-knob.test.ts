import assert from 'node:assert/strict';
import { test } from 'node:test';
import { colorKnob, tuningColor } from './color-knob.ts';

test('saved palette keys and free picker colours render through the same binding', () => {
  const swatches = [{ label: 'Ochre', value: 'ochre-ink', color: '#a96718' }];
  const ink = colorKnob('ink', { label: 'Ink', initial: 'ochre-ink', swatches });
  assert.equal(ink.editor.validate('ochre-ink'), true);
  assert.equal(ink.editor.validate('#50AB32'), true);
  assert.equal(ink.editor.validate('rgb(30,70,10)'), false);
  assert.equal(tuningColor('ochre-ink', swatches), '#a96718');
  assert.equal(tuningColor('#50AB32', swatches), '#50AB32');
  assert.throws(() => colorKnob('ink', { label: 'Ink', initial: 'ochre-ink', swatches: [...swatches, ...swatches] }), /palette/);
});
