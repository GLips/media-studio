// The reference rides on TypeScript's unstable API, so an upgrade that changes it should fail here, not in `studio api`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findStudioApiExport, formatStudioApiExport, readStudioApiExports } from './studio-api-reference.ts';

test("every export a project imports, #studio's and the storyboard's, resolves to its declaration, signature and doc", () => {
  const exports = readStudioApiExports();
  assert.deepEqual(exports.filter((e) => e.file === '?' || !e.signatures.length).map((e) => e.name), []);
  assert.equal(findStudioApiExport(exports, 'BounceBall').importFrom, '#studio');
  assert.ok(!exports.some(e => e.importFrom.startsWith('#lib/picture/reel/models/') || e.name === 'bouncingBallAt'));
  const fit = findStudioApiExport(exports, 'fitTake');
  assert.equal(fit.file, 'lib/footage/capture/studio/take.ts');
  assert.match(fit.signatures[0], /^function fitTake<T extends Take>\(take: T, pins:/);
  assert.match(fit.doc, /^Pins take moments to scene times/);
  assert.equal(findStudioApiExport(exports, 'defineStoryboard').importFrom, '#lib/timing/storyboard/models/storyboard.ts');
  // A component's props, which its signature only names, are printed as declared, comments and all.
  assert.match(findStudioApiExport(exports, 'ZoomOnPoint').signatures.join('\n'), /type ZoomOnPointProps = \{[\s\S]*Where to aim, in the picture's pixels[\s\S]*focus: Point/);
});

test('a reel model lookup gives the feature import for either a value or a type', () => {
  const exports = readStudioApiExports('lookup');
  for (const [name, declaration] of [['bouncingBallAt', 'import'], ['BallLaunch', 'import type']]) {
    const entry = formatStudioApiExport(findStudioApiExport(exports, name));
    assert.equal(entry.split('\n')[0], `${declaration} { ${name} } from '#lib/picture/reel/models/bounce.ts';`);
  }
});
