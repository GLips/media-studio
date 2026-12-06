import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPictureFrameCache } from './picture-frame-cache.ts';

import { picturePreviewBudget } from './picture-preview-budget.ts';

test('a held view does no work and two panes share one budget across edits and wraps', () => {
  const budget = picturePreviewBudget(2);
  const events: string[] = [];
  let next = 0;
  function stage() {
    return createPictureFrameCache(1, {
      allocate() { const id = ++next; return { id, destroy: () => events.push('free ' + id) }; },
      capture: slot => events.push('save ' + slot.id),
      present: slot => events.push('show ' + slot.id),
    }, budget);
  }
  const a = stage(), b = stage();
  a.save('wire');
  assert.equal(a.show('wire'), true);
  a.save('colour');
  assert.equal(a.show('wire'), true);
  b.save('actor at 45°');
  assert.equal(a.show('colour'), false);
  assert.equal(a.show('wire'), true);
  a.clear();
  b.clear();
  assert.deepEqual(events, ['save 1', 'save 2', 'show 1', 'save 3', 'free 2', 'free 1', 'free 3']);
});
