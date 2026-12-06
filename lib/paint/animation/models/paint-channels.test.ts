import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paintChannelConflicts } from './paint-channels.ts';

test('a pin has one motion source while other pins and the parent can move independently', () => {
  assert.deepEqual(paintChannelConflicts([
    {channel: 'deform', target: 'frog/throat', origin: 'puff'},
    {channel: 'place', target: 'frog', origin: 'hop'},
    {channel: 'deform', target: 'frog/throat', origin: 'gulp'},
  ]), ['gulp writes deform on frog/throat, already bound by puff']);
});
