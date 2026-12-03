// workspace-paint-kit-roles-check.ts: a test per paint kit in work/paint-kits/: it's named for its folder, each of its
// roles names a brush the kit it names holds, and a kit with paint binds a technique needing only the standard roles,
// each role's brush measured, so a technique swapping it in sizes it. A flat-colour kit binds none: a technique's
// sheets are painted in a medium.
//
// `npm run test:workspace` and `npm test` run it by name. It isn't a `.test.ts`, so the studio's own gate (lib's
// specs, what a clean clone holds) never reads work/.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fillBrushRole, STANDARD_BRUSH_ROLES } from '#lib/paint/brush/models/brush-role.ts';
import { importPaintKit } from '#lib/paint/paint-kit/engine/paint-kit-probe-medium.ts';
import { STUDIO_PAINT_KITS_DIR } from '#lib/platform/project/engine/studio-project.ts';
import { stampBrushMeasuredProfile } from '#lib/paint/brush/models/stamp-brush-profile.ts';
import { paintingKitBrush, paintingKitCatalogue } from '#lib/paint/document/models/painting-paint-kits.ts';
import bundled from '#lib/paint/paint-kit/engine/node-paint-kits.ts';
import { inkLineTechnique } from '../models/line-technique.ts';
import { bindTechnique, deriveTechnique } from '../models/paint-technique.ts';

/** A technique asking for every standard role and nothing of its medium: what any standard kit must run. */
const standardTechnique = deriveTechnique(inkLineTechnique, { name: 'standard', needs: [fillBrushRole] });

const names = readdirSync(STUDIO_PAINT_KITS_DIR, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? [entry.name] : []));
const kits = new Map((await Promise.all(names.map(async (name) => [name, await importPaintKit(STUDIO_PAINT_KITS_DIR, name)] as const)))
  .flatMap(([name, kit]) => (kit ? [[name, kit] as const] : [])));

const catalogue = paintingKitCatalogue(bundled, null);

for (const [name, kit] of kits) {
  test(`paint kit ${name} names itself for its folder, supplies the standard roles from brushes the kits it names hold, and runs a technique needing only those`, () => {
    assert.equal(kit.name, name);
    for (const { key } of STANDARD_BRUSH_ROLES) assert.ok(kit.roles[key], `${name} supplies no ${key} brush`);
    for (const [role, ref] of Object.entries(kit.roles)) {
      const source = kits.get(ref.kit);
      assert.ok(source, `${name}'s ${role} brush is in kit ${ref.kit}, which work/paint-kits/ doesn't hold`);
      assert.ok(Object.hasOwn(source.brushes, ref.brush), `${name}'s ${role} brush is ${ref.kit}'s ${ref.brush}, and ${ref.kit} has no such brush: its brushes are ${Object.keys(source.brushes).join(', ')}`);
    }
    if (!kit.paint) return;
    bindTechnique(standardTechnique, { kit });
    for (const [role, ref] of Object.entries(kit.roles)) {
      const brush = paintingKitBrush(catalogue, ref);
      assert.ok(brush, `${name}'s ${role} brush, ${ref.kit}'s ${ref.brush}, isn't imported: import its pack`);
      stampBrushMeasuredProfile(brush);
    }
  });
}
