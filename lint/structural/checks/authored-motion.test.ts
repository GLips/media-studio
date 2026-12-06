import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCheckOnFiles } from '../spec-tree.ts';

test('scene interpolation and hand-rolled clock ramps fail, while a spatial mixer and a move pass', () => {
  const findings = runCheckOnFiles('authored-motion', {
    'work/projects/demo/scenes/roof.tsx': `
      import { interpolate as pose } from 'remotion';
      import * as animation from 'remotion';
      animation.spring({ frame: 3 });
      const wrong = frame => Math.max(0, Math.min(1, (frame - 8) / 12));
      function slide(frame) { const u = (frame - start) / duration; return x + (goal - x) * u; }
      const direct = frame => lerp(0, 20, frame / duration);
      const reveal = t => saturate(t / duration);
      const alternate = frame => keys.findLastIndex(k => k.at <= frame);
      const lastPose = frame => poses.findLast(p => p.at <= frame);
      const depth = x => Math.min(1, (x - left) / width);
      const drawn = performance(0, [{at:8, duration:12, to:1}]);
    `,
  });
  assert.deepEqual(findings.map(f => f.key).toSorted(), ['Handwritten pose interpolation', 'Handwritten pose interpolation', 'Handwritten timing ramp', 'Handwritten timing ramp', 'Independent pose timeline', 'Independent pose timeline', 'interpolate', 'spring']);
});
