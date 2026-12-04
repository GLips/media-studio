import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Subject } from '#lib/paint/subject/models/subject.ts';
import { drawingSchedule } from '#lib/timing/drawings/models/drawing-schedule.ts';
import { techniqueDrawingChain } from './technique-drawing-chain.ts';
import type { TechniqueDrawingAccess } from './technique-step.ts';

const poses = drawingSchedule({ fps: 12 }), source = {};
const subjectAt = (index: number) => ({ id: `pose ${index}` }) as unknown as Subject;
const access = (index: number): TechniqueDrawingAccess => {
  const current = poses.indexed(0, index);
  return { current, source, scope: 'sheet', indexed: i => poses.indexed(0, i), subject: subjectAt, at: () => { throw new Error('the chain reads poses alone'); } };
};

test('each drawing builds on the one before it from the phase\'s start, once, whichever is asked for first', () => {
  const built: string[] = [];
  const chain = techniqueDrawingChain<string>((subject, before) => {
    built.push(subject.id);
    return `${before ?? 'start'} > ${subject.id}`;
  });
  const chainAt = (index: number) => chain(access(index), subjectAt(index));
  assert.equal(chainAt(2), 'start > pose 0 > pose 1 > pose 2');
  assert.equal(chainAt(1), 'start > pose 0 > pose 1');
  assert.equal(chainAt(3), 'start > pose 0 > pose 1 > pose 2 > pose 3');
  assert.deepEqual(built, ['pose 0', 'pose 1', 'pose 2', 'pose 3']);
});
