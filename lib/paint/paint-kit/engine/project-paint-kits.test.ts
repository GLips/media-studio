import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { studioTempRoot } from '#lib/platform/temp/engine/studio-temp.ts';
import { STAMP_PAINT_ASSETS_VERSION } from '#lib/paint/brush-packs/models/stamp-paint-pack.ts';
import { workspacePaintKitsModule, writeProjectPaintKitsModule } from './project-paint-kits.ts';
import { readPaintKitProbeMedium } from './paint-kit-probe-medium.ts';
import { replaceStampPaintPack } from '#lib/paint/brush-packs/engine/stamp-paint-pack-files.ts';
import { measureStampPaintPackProfiles } from '#lib/paint/brush-packs/engine/import-stamp-paint-pack.ts';

let workspaces = 0;
const washBrush = { main: { settings: {}, tip: { kit: 'wash', pack: 'vvds', file: 'tips/wash-01.png' } } };
const toothBrush = { main: { settings: {}, tip: { kit: 'wash', pack: 'grain', file: 'tips/tooth.png' } } };
/** A Procreate pack's manifest holding `brushes`, listing `files`. */
const packManifest = (files: readonly string[], brushes: object, version = STAMP_PAINT_ASSETS_VERSION) => ({
  version, app: 'procreate', files, brushes, source: { archive: 'pack.zip', sha256: '' }, skipped: {}, previews: {}, palettes: {}, papers: {},
});

function washProject(kits: readonly string[]) {
  const root = join(studioTempRoot(), `kits-${++workspaces}`);
  const project = join(root, 'work', 'projects', 'p'), kit = join(root, 'work', 'paint-kits', 'wash');
  mkdirSync(project, { recursive: true });
  mkdirSync(kit, { recursive: true });
  writeFileSync(join(project, 'project.ts'), `export default ${JSON.stringify({ capability: 'silent', paintKits: kits })};\n`);
  const packs = { vvds: { source: 'VVDS Watercolor Studio, from Creative Market' }, grain: { source: 'Grain Pack, from the Grain shop' } };
  const brushes = { wash: { pack: 'vvds', brush: 'Wet Wash' }, tooth: { pack: 'grain', brush: 'Tooth' } };
  // paint-kit.ts is read with require, which caches it: write it before the first check.
  const writeStyle = (paper: object) => writeFileSync(join(kit, 'paint-kit.ts'), `export default ${JSON.stringify({ packs, brushes, palette: { sky: '#88aacc' }, paper })};\n`);
  writeStyle({ color: '#f4efe4' });
  const importPack = (pack: string, manifest: object, files: readonly string[]) => replaceStampPaintPack({ kitsDir: join(root, 'work', 'paint-kits'), kit: 'wash', pack }, (generation) => {
    for (const file of files) {
      mkdirSync(join(generation, file, '..'), { recursive: true });
      writeFileSync(join(generation, file), '');
    }
    writeFileSync(join(generation, 'manifest.json'), JSON.stringify(manifest));
    return {};
  });
  return { project, kitsDir: join(root, 'work', 'paint-kits'), importPack, writeStyle };
}

test('a named kit stops the bundle until each pack is imported, whole, at the version the studio reads, then serves the images it paints with and the profiles its import stored', async () => {
  const { project, kitsDir, importPack } = washProject(['wash']);
  await importPack('vvds', packManifest(['tips/wash-01.png', 'grains/paper.png'], {}), ['tips/wash-01.png']);
  assert.throws(() => writeProjectPaintKitsModule(project), {
    message: 'paintKits: wash can\'t paint until its packs are imported in work/paint-kits/wash/ (brushes/ isn\'t in git, so each machine imports its own; studio brushes import --help):\n'
      + '  brushes/vvds/grains/paper.png: VVDS Watercolor Studio, from Creative Market\n'
      + '  brushes/grain/: not imported: Grain Pack, from the Grain shop\n'
      + '  brushes.wash: vvds has no brush "Wet Wash"; import it again from VVDS Watercolor Studio, from Creative Market',
  });

  await importPack('vvds', packManifest(['tips/wash-01.png', 'grains/paper.png'], { 'Wet Wash': washBrush }), ['tips/wash-01.png', 'grains/paper.png']);
  await importPack('grain', packManifest([], {}, STAMP_PAINT_ASSETS_VERSION - 1), []);
  assert.throws(() => writeProjectPaintKitsModule(project), {
    message: new RegExp(`  brushes/grain/: .*manifest\\.json: imported as version ${STAMP_PAINT_ASSETS_VERSION - 1}, and the studio reads version ${STAMP_PAINT_ASSETS_VERSION}; import it again with studio brushes import \\(Grain Pack, from the Grain shop\\)$`),
  });

  await importPack('grain', packManifest(['tips/tooth.png'], { Tooth: toothBrush }), ['tips/tooth.png']);
  // The import keys its profiles in the medium the kit probes in, as the bundle finds them.
  const { medium } = await readPaintKitProbeMedium(kitsDir, 'wash');
  await measureStampPaintPackProfiles({ kitsDir, kit: 'wash', pack: 'vvds' }, {
    medium, measure: async ({ brushes, onMeasured }) => brushes.forEach(({ name }) => onMeasured(name, { kind: 'refused', why: 'a stand-in' })),
  });
  const module = readFileSync(writeProjectPaintKitsModule(project), 'utf8');
  assert.match(module, /^import image0_0 from "\.\.\/\.\.\/\.\.\/paint-kits\/wash\/brushes\/vvds\/generations\/[^/]+\/tips\/wash-01\.png";$/m);
  assert.match(module, /^      "vvds\/tips\/wash-01\.png": image0_0,$/m);
  assert.match(module, /^import profile0_0_0 from "\.\.\/\.\.\/\.\.\/paint-kits\/wash\/brushes\/vvds\/profiles\/wet-wash-[0-9a-f]{32}\.json";$/m);
  assert.match(module, /^    profiles: \{ "vvds": \{ "Wet Wash": profile0_0_0 \}, "grain": \{\} \},$/m);
});

test("a kit's paper must be a file its pack's import wrote", async () => {
  const { project, importPack, writeStyle } = washProject(['wash']);
  await importPack('vvds', packManifest(['papers/cold-press.png'], { 'Wet Wash': washBrush }), ['papers/cold-press.png']);
  await importPack('grain', packManifest([], { Tooth: toothBrush }), []);
  writeStyle({ color: '#f4efe4', image: { pack: 'vvds', file: 'papers/hot-press.png' }, grain: { image: { pack: 'paper', file: 'tooth.png' }, scale: 1, depth: 0.3 } });
  assert.throws(() => writeProjectPaintKitsModule(project), {
    message: /  paper\.image: vvds has no file papers\/hot-press\.png; import it again from VVDS Watercolor Studio, from Creative Market\n  paper\.grain: names the pack paper, which isn't in packs$/,
  });
});

test('a project that names no kit bundles without one, and a name work/paint-kits/ lacks is refused', () => {
  writeProjectPaintKitsModule(washProject([]).project);
  assert.throws(() => writeProjectPaintKitsModule(washProject(['wahs']).project), {
    message: 'paintKits: p\'s project.ts names "wahs", which isn\'t a kit (work/paint-kits/ has wash)',
  });
});

test("the studio app serves every workspace kit, and one that can't paint here throws its problems only when a scene asks for it", async () => {
  const { kitsDir, importPack } = washProject([]);
  const refused = workspacePaintKitsModule(kitsDir).source;
  assert.doesNotMatch(refused, /^import kit0/m);
  assert.match(refused, /^Object\.defineProperty\(kits, "wash", \{ get\(\) \{ throw new Error\("paintKits: wash can't paint until its packs are imported.*brushes\/grain\/: not imported/m);

  await importPack('vvds', packManifest(['tips/wash-01.png'], { 'Wet Wash': washBrush }), ['tips/wash-01.png']);
  await importPack('grain', packManifest(['tips/tooth.png'], { Tooth: toothBrush }), ['tips/tooth.png']);
  const served = workspacePaintKitsModule(kitsDir).source;
  assert.ok(served.includes(`import kit0 from ${JSON.stringify(join(kitsDir, 'wash', 'paint-kit.ts'))};`));
  assert.doesNotMatch(served, /defineProperty/);
});
